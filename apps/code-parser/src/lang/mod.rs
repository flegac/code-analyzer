//! Supported languages: file detection, module naming and the per-language conventions the resolver needs.
//! A language is a plugin (see `plugin`): data loaded by a registry.

mod common;
pub(crate) mod id;
mod notebook;
mod pg_dump;
mod plugin;
mod signature;
mod sql_recovery;

use std::path::Path;

use tree_sitter::Tree;

use crate::facts::FileFacts;

use self::plugin::Plugin;
use self::plugin::manifest::Resolution;
pub use self::plugin::{Assets, MANIFEST_FILE, PluginError, PluginInfo, Registry, Scope, manifest};

pub use self::id::Lang;

impl std::fmt::Debug for Lang {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.name())
    }
}

impl std::str::FromStr for Lang {
    type Err = String;

    fn from_str(name: &str) -> Result<Self, String> {
        Self::find(name).ok_or_else(|| {
            let known: Vec<&str> = Self::all().iter().map(|lang| lang.name()).collect();
            format!("unknown language {name:?}; known: {}", known.join(", "))
        })
    }
}

impl Lang {
    /// The shared languages currently accepting files.
    pub fn all() -> Vec<Lang> {
        Registry::langs(None)
    }

    /// A shared language by id or alias.
    pub fn find(name: &str) -> Option<Lang> {
        Registry::find(None, name)
    }

    /// The default language this one is, or replaces; itself when it is neither. To compare with the constants.
    pub fn family(self) -> Lang {
        plugin::default_position(self.name()).map_or(self, Lang)
    }

    fn plugin(self) -> std::sync::Arc<Plugin> {
        Registry::plugin(self)
    }

    pub fn name(self) -> &'static str {
        self.plugin().name
    }

    /// How imports of this language are mapped onto files and definitions.
    pub fn resolution(self) -> Resolution {
        self.plugin().manifest.resolution
    }

    /// C-like languages share their syntax tree vocabulary, their `#include` and their global scope.
    pub fn is_c_like(self) -> bool {
        self.resolution() == Resolution::CInclude
    }

    /// Shared language of a file, from its name. Declaration files and minified bundles are skipped.
    pub fn from_path(path: &Path) -> Option<Self> {
        Registry::of_file(None, path)
    }

    /// Languages where a bare name inside a method may be a member of the enclosing type.
    pub fn has_implicit_this(self) -> bool {
        self.plugin().manifest.conventions.implicit_this
    }

    /// Languages where a name not imported can still be a definition of another file (same package, header).
    pub fn has_global_scope(self) -> bool {
        self.plugin().manifest.conventions.global_scope
    }

    /// Names designating the enclosing instance or type.
    pub fn is_self_name(self, name: &str) -> bool {
        self.plugin()
            .manifest
            .conventions
            .self_names
            .iter()
            .any(|candidate| candidate == name)
    }

    /// Methods that modify their receiver, so `self.items.push(x)` writes `items`.
    pub fn is_mutator(self, method: &str) -> bool {
        self.plugin()
            .manifest
            .conventions
            .mutators
            .iter()
            .any(|candidate| candidate == method)
    }

    /// A path or import specifier without the suffix the language drops from module names (`.ts`).
    pub fn strip_module_suffix(self, path: &str) -> String {
        self.plugin().strip_suffix(path).to_owned()
    }

    /// Parses a file, reusing the edited `old` tree when there is one; `None` when the grammar cannot be loaded.
    pub fn parse(self, rel: &str, source: &[u8], old: Option<&Tree>) -> Option<Tree> {
        self.plugin().parse(rel, source, old)
    }

    /// Parses one file and extracts its facts; `None` when the grammar cannot be loaded or parsing fails.
    pub fn extract(self, rel: &str, source: &[u8], root: &Path) -> Option<FileFacts> {
        let source = if self.family() == Lang::Sql {
            pg_dump::readable(source)
        } else if notebook::is_notebook(rel) {
            notebook::readable(source)
        } else {
            std::borrow::Cow::Borrowed(source)
        };
        let mut tree = self.parse(rel, &source, None)?;
        if self.family() == Lang::Sql {
            tree = self.recovered(rel, &source, tree);
        }
        Some(self.facts_of(rel, &source, root, &tree))
    }

    /// The tree of a SQL script read again without the prose that hid statements, when that leaves fewer errors.
    fn recovered(self, rel: &str, source: &[u8], tree: Tree) -> Tree {
        let Some(blanked) = sql_recovery::blanked(source, &tree) else {
            return tree;
        };
        match self.parse(rel, &blanked, None) {
            Some(again) if sql_recovery::errors(&again) < sql_recovery::errors(&tree) => again,
            _ => tree,
        }
    }

    /// The facts of a file whose syntax tree is already built.
    pub fn facts_of(self, rel: &str, source: &[u8], root: &Path, tree: &Tree) -> FileFacts {
        self.plugin().facts_of(self, rel, source, root, tree)
    }
}

#[cfg(test)]
mod tests;
