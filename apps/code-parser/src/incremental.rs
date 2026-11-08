//! Incremental analysis of a code base kept in memory.
//!
//! A [`Workspace`] holds, per source file, its text, its syntax tree and its facts. A change on disk
//! or an edit reparses only the touched files, reusing the previous tree (tree-sitter re-parses just
//! the edited region), then the graph is resolved again from the cached facts. Each change comes back
//! as a [`GraphDelta`] that a client can apply to the graph it already has.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt;
use std::fs;
use std::path::{Component, Path, PathBuf};

use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use tree_sitter::{InputEdit, Point, Tree, TreeCursor};

use crate::facts::FileFacts;
use crate::graph::{CodeGraph, Edge, EdgeKind, Node, NodeKind};
use crate::lang::Lang;
use crate::mentions::{self, Mentions};
use crate::projects::Projects;
use crate::scip::ScipIndex;
use crate::walk::{self, SourceFile, WalkFilter};
use crate::{Options, Stats, git_revision, load_scip, meta_for, resolve};

const MAX_TEXT_PREVIEW: usize = 80;
const MAX_DIAGNOSTICS: usize = 20;

mod buffer;
mod graph;
mod types;

pub use self::types::*;
use self::{buffer::*, graph::*};

/// A code base kept parsed in memory.
pub struct Workspace {
    root: PathBuf,
    name: String,
    options: Options,
    filter: WalkFilter,
    files: BTreeMap<String, Buffer>,
    scip: Option<ScipIndex>,
    git_revision: Option<String>,
    graph: CodeGraph,
    revision: u64,
    stats: Stats,
}

impl Workspace {
    /// Parses every source file below `root`, in parallel.
    pub fn open(root: &Path, name: &str, options: Options) -> Result<Self, WorkspaceError> {
        if !root.is_dir() {
            return Err(WorkspaceError::NotADirectory(root.to_path_buf()));
        }
        let discovered = walk::discover(root, &options.walk)?;
        let parsed: Vec<(String, Buffer)> = discovered
            .files
            .par_iter()
            .filter_map(|file| Buffer::read(root, file).map(|buffer| (file.rel.clone(), buffer)))
            .collect();
        let mut stats = Stats {
            too_large: discovered.too_large,
            unreadable: discovered.files.len() - parsed.len(),
            ..Stats::default()
        };
        let files: BTreeMap<String, Buffer> = parsed.into_iter().collect();

        let scip = load_scip(root, &options.scip)?;
        stats.count_scip(scip.as_ref());
        let git_revision = git_revision(root);
        let filter = WalkFilter::new(root, &options.walk)?;

        let (graph, duplicated) = build(root, name, &files, scip.as_ref(), git_revision.clone());
        stats.measure(files.len() - duplicated, duplicated, &graph);

        Ok(Self {
            root: root.to_path_buf(),
            name: name.to_owned(),
            options,
            filter,
            files,
            scip,
            git_revision,
            graph,
            revision: 0,
            stats,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn graph(&self) -> &CodeGraph {
        &self.graph
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn stats(&self) -> &Stats {
        &self.stats
    }

    pub fn files(&self) -> Vec<FileInfo> {
        self.files
            .iter()
            .map(|(path, buffer)| FileInfo {
                path: path.clone(),
                lang: buffer.lang.name(),
                module: buffer.facts.module.clone(),
                lines: buffer.facts.lines,
                bytes: buffer.text.len(),
            })
            .collect()
    }

    pub fn source(&self, rel: &str) -> Option<&str> {
        self.files.get(rel).map(|buffer| buffer.text.as_str())
    }

    /// The concrete syntax tree of a file, down to `max_depth` levels.
    pub fn cst(&self, rel: &str, max_depth: usize) -> Option<CstNode> {
        let buffer = self.files.get(rel)?;
        let mut cursor = buffer.tree.walk();
        Some(cst_node(&mut cursor, &buffer.text, max_depth))
    }

    /// Takes into account files reported as touched on disk (created, changed, removed, moved folders).
    /// `None` when nothing the workspace knows about actually changed.
    pub fn refresh(&mut self, touched: &[PathBuf]) -> Result<Option<Change>, WorkspaceError> {
        let candidates = self.candidates(touched)?;
        let mut changed = Vec::new();
        for rel in candidates {
            if self.reload(&rel)? {
                changed.push(rel);
            }
        }
        Ok((!changed.is_empty()).then(|| self.commit(changed)))
    }

    /// Edits a known file in memory and on disk.
    pub fn edit(&mut self, rel: &str, edits: &[TextEdit]) -> Result<Change, WorkspaceError> {
        let root = self.root.clone();
        let buffer = self
            .files
            .get_mut(rel)
            .ok_or_else(|| WorkspaceError::UnknownFile(rel.to_owned()))?;
        buffer.apply(&root, rel, edits)?;
        write_atomically(&root.join(rel), &buffer.text)?;
        Ok(self.commit(vec![rel.to_owned()]))
    }

    /// Replaces the whole text of a known file.
    pub fn replace(&mut self, rel: &str, text: &str) -> Result<Change, WorkspaceError> {
        let root = self.root.clone();
        let buffer = self
            .files
            .get_mut(rel)
            .ok_or_else(|| WorkspaceError::UnknownFile(rel.to_owned()))?;
        buffer.replace(&root, rel, text)?;
        write_atomically(&root.join(rel), &buffer.text)?;
        Ok(self.commit(vec![rel.to_owned()]))
    }

    /// The source of a node: the whole file for a module, else the lines of its definition.
    pub fn node_source(&self, id: &str) -> Result<NodeSource, WorkspaceError> {
        let node = self
            .graph
            .nodes
            .iter()
            .find(|node| node.id == id)
            .ok_or_else(|| WorkspaceError::NotEditable(format!("unknown node {id:?}")))?;
        let loc = node.loc.as_ref().ok_or_else(|| {
            WorkspaceError::NotEditable(format!("{id:?} has no source of its own"))
        })?;
        let buffer = self
            .files
            .get(&loc.file)
            .ok_or_else(|| WorkspaceError::UnknownFile(loc.file.clone()))?;

        let (start, end, start_line, end_line) = if node.kind == NodeKind::Module {
            (0, buffer.text.len(), 1, buffer.facts.lines)
        } else {
            let (start, end) = line_range(&buffer.text, loc.line, loc.end_line);
            (start, end, loc.line, loc.end_line)
        };
        Ok(NodeSource {
            id: id.to_owned(),
            kind: node.kind,
            path: loc.file.clone(),
            lang: buffer.lang.name(),
            start,
            end,
            start_line,
            end_line,
            text: buffer.text[start..end].to_owned(),
        })
    }

    /// The syntax problems the file would have once `edits` are applied; nothing is changed.
    pub fn check(&self, rel: &str, edits: &[TextEdit]) -> Result<Vec<Diagnostic>, WorkspaceError> {
        let buffer = self
            .files
            .get(rel)
            .ok_or_else(|| WorkspaceError::UnknownFile(rel.to_owned()))?;
        let text = apply_edits(&buffer.text, rel, edits)?;
        let tree = buffer
            .lang
            .parse(rel, text.as_bytes(), None)
            .ok_or_else(|| WorkspaceError::Other(format!("cannot parse {rel:?}")))?;
        Ok(diagnostics(&tree, &text))
    }

    /// Replaces the source of a node by `text`, provided it still reads `original`.
    pub fn replace_node(
        &mut self,
        id: &str,
        original: &str,
        text: &str,
    ) -> Result<Change, WorkspaceError> {
        let source = self.node_source(id)?;
        if source.text != original {
            return Err(WorkspaceError::Conflict(format!(
                "{id:?} changed since it was read: reload it before applying"
            )));
        }
        self.edit(
            &source.path,
            &[TextEdit {
                start: source.start,
                end: source.end,
                text: text.to_owned(),
            }],
        )
    }

    /// Creates a new source file.
    pub fn create(&mut self, rel: &str, text: &str) -> Result<Change, WorkspaceError> {
        let plain_path = Path::new(rel)
            .components()
            .all(|part| matches!(part, Component::Normal(_)));
        let Some(lang) = Lang::from_path(Path::new(rel)).filter(|_| plain_path) else {
            return Err(WorkspaceError::InvalidEdit(format!(
                "{rel:?} is not a relative path to a supported source file"
            )));
        };
        let target = self.root.join(rel);
        if self.files.contains_key(rel) || target.exists() {
            return Err(WorkspaceError::InvalidEdit(format!(
                "{rel:?} already exists"
            )));
        }
        let buffer = Buffer::parse_new(&self.root, rel, lang, text.to_owned())
            .ok_or_else(|| WorkspaceError::Other(format!("cannot parse {rel:?}")))?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| WorkspaceError::Io(error.to_string()))?;
        }
        write_atomically(&target, text)?;
        self.files.insert(rel.to_owned(), buffer);
        Ok(self.commit(vec![rel.to_owned()]))
    }

    /// Relative paths to look at: the touched files, the files of touched folders, the known files
    /// below a folder that may be gone.
    fn candidates(&self, touched: &[PathBuf]) -> Result<BTreeSet<String>, WorkspaceError> {
        let mut candidates = BTreeSet::new();
        for path in touched {
            let Some(rel) = self.relative(path) else {
                continue;
            };
            if rel.is_empty() || self.filter.is_ignored(&rel, path.is_dir()) {
                continue;
            }
            if path.is_dir() {
                for file in walk::discover_in(&self.root, path, &self.options.walk)?.files {
                    candidates.insert(file.rel);
                }
            } else {
                candidates.insert(rel.clone());
            }
            let below = format!("{rel}/");
            candidates.extend(
                self.files
                    .keys()
                    .filter(|known| known.starts_with(&below))
                    .cloned(),
            );
        }
        Ok(candidates)
    }

    fn relative(&self, path: &Path) -> Option<String> {
        let relative = path.strip_prefix(&self.root).ok()?;
        Some(
            relative
                .components()
                .map(|part| part.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/"),
        )
    }

    /// Brings one file in line with the disk; true when its text changed in the workspace.
    fn reload(&mut self, rel: &str) -> Result<bool, WorkspaceError> {
        let path = self.root.join(rel);
        let text = fs::read_to_string(&path)
            .ok()
            .filter(|text| text.len() as u64 <= self.options.walk.max_bytes);
        let known = self.files.contains_key(rel);

        let Some(text) = text else {
            return Ok(self.files.remove(rel).is_some());
        };
        if known {
            let root = self.root.clone();
            let buffer = self.files.get_mut(rel).expect("checked above");
            if buffer.text == text {
                return Ok(false);
            }
            buffer.replace(&root, rel, &text)?;
            return Ok(true);
        }
        let Some(lang) = self.filter.accepts(rel) else {
            return Ok(false);
        };
        match Buffer::parse_new(&self.root, rel, lang, text) {
            Some(buffer) => {
                self.files.insert(rel.to_owned(), buffer);
                Ok(true)
            }
            None => Ok(false),
        }
    }

    /// Resolves the graph again from the cached facts and describes what changed.
    fn commit(&mut self, files: Vec<String>) -> Change {
        let (graph, duplicated) = build(
            &self.root,
            &self.name,
            &self.files,
            self.scip.as_ref(),
            self.git_revision.clone(),
        );
        let delta = diff_graphs(&self.graph, &graph);
        self.stats
            .measure(self.files.len() - duplicated, duplicated, &graph);
        self.graph = graph;
        self.revision += 1;
        Change {
            revision: self.revision,
            files,
            delta,
        }
    }
}

#[cfg(test)]
mod tests;
