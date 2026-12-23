//! Language plugins: a language is data (a manifest, a tree-sitter grammar compiled to WebAssembly and tree-sitter
//! queries) that the parser loads at start-up (the embedded defaults) or at run time (plugins added to a running server).

mod cargo;
mod engine;
pub mod manifest;
mod processors;
mod registry;
mod runtime;
mod testing;
#[cfg(test)]
mod testing_tests;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Weak};

use tree_sitter::Tree;

pub use self::manifest::MANIFEST_FILE;
use self::manifest::{Manifest, ModuleStrategy};
pub(super) use self::registry::default_position;
pub use self::registry::{PluginError, PluginInfo, Registry, Scope};
use self::runtime::Runtime;
use super::Lang;
use super::common::Cx;
use crate::facts::FileFacts;

/// The files of a plugin by their path inside it (`plugin.json`, `grammar.wasm`, `queries/defs.scm`).
pub type Assets = BTreeMap<String, Vec<u8>>;

static NEXT_UID: AtomicU64 = AtomicU64::new(1);

/// A loaded plugin. Immutable: replacing a language builds a new one.
pub struct Plugin {
    pub manifest: Manifest,
    /// Embedded with the parser (as opposed to added at run time).
    pub builtin: bool,
    pub(crate) name: &'static str,
    uid: u64,
    /// Thread-local runtimes watch this to drop themselves when the plugin is gone.
    token: Arc<()>,
    grammars: Vec<Grammar>,
    queries: String,
    syntax: engine::Syntax,
    test_rules: testing::TestRules,
    assets: Assets,
}

struct Grammar {
    extensions: Vec<String>,
    name: String,
    wasm: Arc<[u8]>,
}

impl std::fmt::Debug for Plugin {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Plugin")
            .field("id", &self.manifest.id)
            .field("builtin", &self.builtin)
            .finish_non_exhaustive()
    }
}

impl Plugin {
    /// Reads and checks a plugin; the grammar is loaded and the queries are compiled once, so a broken plugin is
    /// refused with its reason instead of failing on the first file.
    pub fn build(assets: Assets, builtin: bool) -> Result<Self, String> {
        let manifest_bytes = assets
            .get(MANIFEST_FILE)
            .ok_or_else(|| format!("{MANIFEST_FILE} is missing"))?;
        let manifest: Manifest = serde_json::from_slice(manifest_bytes)
            .map_err(|error| format!("{MANIFEST_FILE}: {error}"))?;
        manifest.validate()?;

        let wasm = |path: &str| -> Result<Arc<[u8]>, String> {
            assets
                .get(path)
                .map(|bytes| Arc::from(bytes.as_slice()))
                .ok_or_else(|| format!("grammar file {path:?} is missing"))
        };
        let mut grammars = vec![Grammar {
            extensions: Vec::new(),
            name: manifest.grammar.name.clone(),
            wasm: wasm(&manifest.grammar.wasm)?,
        }];
        for variant in &manifest.grammar.variants {
            grammars.push(Grammar {
                extensions: variant.extensions.clone(),
                name: variant.name.clone(),
                wasm: wasm(&variant.wasm)?,
            });
        }

        let mut queries = String::new();
        for path in &manifest.extraction.queries {
            let bytes = assets
                .get(path)
                .ok_or_else(|| format!("query file {path:?} is missing"))?;
            let text = std::str::from_utf8(bytes).map_err(|_| format!("{path}: not UTF-8"))?;
            queries.push_str(text);
            queries.push('\n');
        }

        let syntax = syntax_of(&manifest);
        let test_rules = testing::TestRules::new(&manifest.tests)?;
        let plugin = Self {
            name: registry::intern(&manifest.id),
            manifest,
            builtin,
            uid: NEXT_UID.fetch_add(1, Ordering::Relaxed),
            token: Arc::new(()),
            grammars,
            queries,
            syntax,
            test_rules,
            assets,
        };
        for variant in 0..plugin.grammars.len() {
            plugin.with_runtime(variant, |_| ()).map_err(|error| {
                let grammar = &plugin.grammars[variant].name;
                format!("grammar {grammar:?}: {error}")
            })?;
        }
        Ok(plugin)
    }

    pub fn assets(&self) -> &Assets {
        &self.assets
    }

    fn weak_token(&self) -> Weak<()> {
        Arc::downgrade(&self.token)
    }

    /// Index of the grammar that parses `rel`: variants claim their extensions, the first grammar takes the rest.
    fn grammar_for(&self, rel: &str) -> usize {
        let extension = Path::new(rel)
            .extension()
            .and_then(|extension| extension.to_str())
            .unwrap_or("");
        self.grammars
            .iter()
            .position(|grammar| grammar.extensions.iter().any(|e| e == extension))
            .unwrap_or(0)
    }

    fn with_runtime<R>(
        &self,
        variant: usize,
        f: impl FnOnce(&mut Runtime) -> R,
    ) -> Result<R, String> {
        runtime::with(self, variant, f)
    }

    pub fn parse(&self, rel: &str, source: &[u8], old: Option<&Tree>) -> Option<Tree> {
        self.with_runtime(self.grammar_for(rel), |runtime| {
            runtime.parser.parse(source, old)
        })
        .ok()
        .flatten()
    }

    /// The facts of a file whose syntax tree is already built.
    pub fn facts_of(
        &self,
        lang: Lang,
        rel: &str,
        source: &[u8],
        root: &Path,
        tree: &Tree,
    ) -> FileFacts {
        let lines = u32::try_from(source.split(|&byte| byte == b'\n').count()).unwrap_or(u32::MAX);
        let mut facts = self.new_facts(lang, rel, root, lines);
        let mut cx = Cx::new(source, &mut facts);
        let _ = self.with_runtime(self.grammar_for(rel), |runtime| {
            engine::extract(
                &self.syntax,
                &runtime.query,
                &runtime.program,
                tree.root_node(),
                &mut cx,
            );
        });
        for processor in &self.manifest.extraction.processors {
            processors::run(processor, tree.root_node(), &mut cx);
        }
        self.test_rules.mark(&mut facts, source);
        facts
    }

    /// The facts of a file before its syntax tree is read: its module.
    fn new_facts(&self, lang: Lang, rel: &str, root: &Path, lines: u32) -> FileFacts {
        let naming = &self.manifest.module;
        match naming.strategy {
            ModuleStrategy::RustCargo => {
                let (module, prefix) = cargo::rust_cargo_module(rel, root);
                let mut facts = FileFacts::new(rel.to_owned(), module, lang, lines);
                facts.crate_prefix = prefix;
                facts
            }
            ModuleStrategy::Path => {
                let (module, is_package) = self.module_of(rel);
                let mut facts = FileFacts::new(rel.to_owned(), module, lang, lines);
                facts.is_package = is_package;
                facts
            }
        }
    }

    /// Removes the first matching suffix of the module naming from a path or import specifier.
    pub fn strip_suffix<'p>(&self, path: &'p str) -> &'p str {
        self.manifest
            .module
            .strip_suffixes
            .iter()
            .find_map(|suffix| path.strip_suffix(suffix.as_str()))
            .unwrap_or(path)
    }

    fn module_of(&self, rel: &str) -> (String, bool) {
        let naming = &self.manifest.module;
        let stem = self.strip_suffix(rel);
        let stem = if stem.len() == rel.len() && !naming.keep_extension {
            // no listed suffix: the extension goes
            rel.rsplit_once('.').map_or(rel, |(stem, _)| stem)
        } else {
            stem
        };
        let mut parts: Vec<&str> = stem.split('/').collect();
        let is_package = parts
            .last()
            .is_some_and(|last| naming.index_files.iter().any(|index| index == last));
        if is_package {
            parts.pop();
        }
        if parts.is_empty() {
            let index = naming.index_files.first().cloned().unwrap_or_default();
            return (index, true);
        }
        (parts.join(&naming.separator), is_package)
    }

    /// Whether the language owns a file, from its name.
    pub fn accepts(&self, file_name: &str) -> bool {
        let files = &self.manifest.files;
        if files
            .exclude_suffixes
            .iter()
            .any(|suffix| file_name.ends_with(suffix.as_str()))
        {
            return false;
        }
        if files.names.iter().any(|name| name == file_name) {
            return true;
        }
        Path::new(file_name)
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| files.extensions.iter().any(|e| e == extension))
    }
}

fn syntax_of(manifest: &Manifest) -> engine::Syntax {
    let set = |names: &[String]| names.iter().cloned().collect::<HashSet<_>>();
    let names = &manifest.extraction.names;
    let types = &manifest.extraction.types;
    engine::Syntax {
        leaf: set(&names.leaf),
        member: names.member.clone(),
        path: set(&names.path),
        path_name: names.path_name.clone(),
        created: names.created.clone(),
        unwrap: names.unwrap.clone(),
        type_leaf: set(&types.leaf),
        type_path: set(&types.path),
        type_wrapper: set(&types.wrapper),
        pattern_leaf: set(&manifest.extraction.patterns.leaf),
        pattern_defaulted: manifest.extraction.patterns.defaulted.clone(),
        pattern_skip: set(&manifest.extraction.patterns.skip),
        trim_names: manifest.extraction.trim_names.clone(),
        imports: manifest.extraction.imports.clone(),
        declarators: manifest.extraction.declarators.clone(),
        ignore: engine::Ignored::new(&manifest.extraction.ignore),
        ignore_references: engine::Ignored::new(&manifest.extraction.ignore_references),
        constant_name: manifest
            .conventions
            .constant_name
            .as_deref()
            .and_then(|pattern| regex::Regex::new(pattern).ok()),
    }
}
