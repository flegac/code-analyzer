//! `code-parser`: parses a code base into a `code-graph/3` document.
//!
//! Pipeline: [`walk`] finds the source files, [`lang`] extracts per-file [`facts`] with tree-sitter
//! (in parallel), [`resolve`] links the facts of all files into a [`graph`], optionally refined
//! with SCIP indexes ([`scip`]).

pub mod audit;
pub mod facts;
pub mod graph;
pub mod incremental;
pub mod lang;
pub mod library;
pub mod projects;
pub mod resolve;
pub mod scip;
#[cfg(feature = "server")]
pub mod server;
pub mod walk;

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, bail};
use rayon::prelude::*;

use crate::facts::FileFacts;
use crate::graph::{CodeGraph, Generator, Meta, rfc3339_utc};
use crate::lang::Lang;
use crate::scip::ScipIndex;
use crate::walk::{SourceFile, WalkOptions};

#[derive(Debug, Clone)]
pub struct Options {
    pub walk: WalkOptions,
    /// SCIP indexes refining the name resolution.
    pub scip: Vec<PathBuf>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Stats {
    pub files: usize,
    pub too_large: usize,
    pub unreadable: usize,
    pub duplicated_modules: usize,
    pub scip_occurrences: usize,
    pub nodes: usize,
    pub edges: usize,
}

impl Stats {
    /// Counts the files kept and the graph built from them.
    pub fn measure(&mut self, files: usize, duplicated_modules: usize, graph: &CodeGraph) {
        self.files = files;
        self.duplicated_modules = duplicated_modules;
        self.nodes = graph.nodes.len();
        self.edges = graph.edges.len();
    }

    pub fn count_scip(&mut self, scip: Option<&ScipIndex>) {
        self.scip_occurrences = scip.map_or(0, ScipIndex::occurrence_count);
    }

    /// What the command line and the server report once a code base is parsed.
    pub fn summary(&self, name: &str) -> String {
        let mut text = format!(
            "{name}: {} files, {} nodes, {} edges",
            self.files, self.nodes, self.edges
        );
        if self.scip_occurrences > 0 {
            text.push_str(&format!(", {} SCIP occurrences", self.scip_occurrences));
        }
        if self.too_large + self.unreadable + self.duplicated_modules > 0 {
            text.push_str(&format!(
                "\nskipped: {} too large, {} unreadable, {} duplicated modules",
                self.too_large, self.unreadable, self.duplicated_modules
            ));
        }
        text
    }
}

/// Writes the graph to `<out>/<name>/graph.json` and returns that path.
pub fn write_project(out: &Path, name: &str, graph: &CodeGraph) -> Result<PathBuf> {
    let directory = out.join(name);
    fs::create_dir_all(&directory).with_context(|| format!("creating {}", directory.display()))?;
    let target = directory.join("graph.json");
    let file =
        fs::File::create(&target).with_context(|| format!("creating {}", target.display()))?;
    serde_json::to_writer_pretty(std::io::BufWriter::new(file), graph)
        .with_context(|| format!("writing {}", target.display()))?;
    Ok(target)
}

/// Parses the code base under `root` and returns its graph.
pub fn analyze(root: &Path, name: &str, options: &Options) -> Result<(CodeGraph, Stats)> {
    if !root.is_dir() {
        bail!("{} is not a directory", root.display());
    }

    let discovered = walk::discover(root, &options.walk)?;
    let extracted: Vec<Option<FileFacts>> = discovered
        .files
        .par_iter()
        .map(|file| extract_file(root, file))
        .collect();

    let mut stats = Stats {
        too_large: discovered.too_large,
        ..Stats::default()
    };
    let mut seen = BTreeSet::new();
    let mut files = Vec::new();
    for facts in extracted {
        let Some(facts) = facts else {
            stats.unreadable += 1;
            continue;
        };
        if seen.insert(facts.module.clone()) {
            files.push(facts);
        } else {
            stats.duplicated_modules += 1;
        }
    }
    stats.files = files.len();

    let scip = load_scip(root, &options.scip)?;
    stats.scip_occurrences = scip.as_ref().map_or(0, ScipIndex::occurrence_count);

    let languages: BTreeSet<&str> = files.iter().map(|file| file.lang.name()).collect();
    let meta = meta_for(root, name, &languages, git_revision(root));

    let mut graph = resolve::build_graph(&files, scip.as_ref(), meta);
    projects::Projects::detect(root, name, &files).assign(&mut graph);
    stats.nodes = graph.nodes.len();
    stats.edges = graph.edges.len();
    Ok((graph, stats))
}

/// The metadata of a graph generated now.
pub(crate) fn meta_for(
    root: &Path,
    name: &str,
    languages: &BTreeSet<&str>,
    revision: Option<String>,
) -> Meta {
    Meta {
        name: name.to_owned(),
        languages: languages.iter().map(|lang| (*lang).to_owned()).collect(),
        root: root.to_string_lossy().replace('\\', "/"),
        generator: Generator {
            name: env!("CARGO_PKG_NAME").to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
        },
        generated_at: rfc3339_utc(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |elapsed| elapsed.as_secs()),
        ),
        revision,
        format: graph::FORMAT_REVISION,
    }
}

fn extract_file(root: &Path, file: &SourceFile) -> Option<FileFacts> {
    let source = fs::read(&file.path).ok()?;
    file.lang.extract(&file.rel, &source, root)
}

pub(crate) fn load_scip(root: &Path, paths: &[PathBuf]) -> Result<Option<ScipIndex>> {
    if paths.is_empty() {
        return Ok(None);
    }
    let mut index = ScipIndex::default();
    for path in paths {
        index
            .load(path, root)
            .with_context(|| format!("loading SCIP index {}", path.display()))?;
    }
    Ok(Some(index))
}

/// Short hash of `HEAD` when `root` is inside a git work tree.
pub(crate) fn git_revision(root: &Path) -> Option<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let revision = String::from_utf8(output.stdout).ok()?.trim().to_owned();
    (!revision.is_empty()).then_some(revision)
}

/// Languages this build can parse.
pub fn supported_languages() -> Vec<&'static str> {
    Lang::all().iter().map(|lang| lang.name()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::EdgeKind;

    fn options() -> Options {
        Options {
            walk: WalkOptions {
                langs: Vec::new(),
                excludes: Vec::new(),
                respect_ignore_files: true,
                max_bytes: 1 << 20,
            },
            scip: Vec::new(),
        }
    }

    #[test]
    fn links_data_and_transformations_across_languages() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("pkg")).unwrap();
        fs::write(
            dir.path().join("pkg/model.py"),
            "class Counter:\n    def __init__(self):\n        self.value = 0\n\n    def bump(self):\n        self.value += 1\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("pkg/app.py"),
            "from pkg.model import Counter\n\ndef main():\n    counter = Counter()\n    counter.bump()\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("lib.ts"),
            "export class Box {\n  size = 0;\n  grow() { this.size += 1; }\n}\n",
        )
        .unwrap();

        let (graph, stats) = analyze(dir.path(), "demo", &options()).unwrap();

        assert_eq!(stats.files, 3);
        assert_eq!(graph.meta.languages, ["python", "typescript"]);
        let has = |source: &str, target: &str, kind: EdgeKind| {
            graph
                .edges
                .iter()
                .any(|e| e.source == source && e.target == target && e.kind == kind)
        };
        assert!(has(
            "pkg.model::Counter/bump",
            "pkg.model::Counter/value",
            EdgeKind::Writes
        ));
        assert!(has("pkg.app::main", "pkg.model::Counter", EdgeKind::Calls));
        assert!(has(
            "pkg.app::main",
            "pkg.model::Counter/bump",
            EdgeKind::Calls
        ));
        assert!(has("lib::Box/grow", "lib::Box/size", EdgeKind::Writes));
    }

    #[test]
    fn rejects_a_missing_directory() {
        let missing = Path::new("/definitely/not/there");

        assert!(analyze(missing, "x", &options()).is_err());
    }
}
