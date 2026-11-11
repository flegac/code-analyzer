//! The description of a language plugin: pure data, read from `plugin.json`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

mod conventions;
mod extraction;
mod lsp;
mod testing;

pub use self::conventions::*;
pub use self::extraction::*;
pub use self::lsp::*;
pub use self::testing::*;

/// Name of the manifest inside a plugin folder or archive.
pub const MANIFEST_FILE: &str = "plugin.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    /// Lowercase identifier, unique among plugins: what documents and requests call the language.
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub description: String,
    /// Other names accepted where a language is asked for (`js` for `typescript`).
    #[serde(default)]
    pub aliases: Vec<String>,
    pub files: Files,
    pub grammar: Grammar,
    /// How a language server is reached, as the Language Server Protocol clients expect it.
    #[serde(default)]
    pub lsp: Option<Lsp>,
    #[serde(default)]
    pub conventions: Conventions,
    #[serde(default)]
    pub module: ModuleNaming,
    #[serde(default)]
    pub resolution: Resolution,
    pub extraction: Extraction,
    /// How the tests of the language are recognised: they are marked in the graph.
    #[serde(default)]
    pub tests: Tests,
}

/// Which files belong to the language.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Files {
    /// Extensions without the dot.
    #[serde(default)]
    pub extensions: Vec<String>,
    /// Whole file names (`Makefile`).
    #[serde(default)]
    pub names: Vec<String>,
    /// File name suffixes that are not sources even though their extension matches (`.d.ts`).
    #[serde(default)]
    pub exclude_suffixes: Vec<String>,
}

/// The tree-sitter grammar, compiled to WebAssembly.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grammar {
    /// Path of the `.wasm` file inside the plugin.
    pub wasm: String,
    /// Name of the grammar, as in `tree_sitter_<name>`.
    pub name: String,
    /// Other grammars for some of the extensions (TSX next to TypeScript).
    #[serde(default)]
    pub variants: Vec<GrammarVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GrammarVariant {
    pub extensions: Vec<String>,
    pub wasm: String,
    pub name: String,
}

impl Manifest {
    /// Checks what the loader relies on, so an invalid plugin is refused with a reason.
    pub fn validate(&self) -> Result<(), String> {
        let valid_id = !self.id.is_empty()
            && self
                .id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
        if !valid_id {
            return Err(format!(
                "plugin id {:?} must be lowercase letters, digits, '-' or '_'",
                self.id
            ));
        }
        if self.files.extensions.is_empty() && self.files.names.is_empty() {
            return Err("files.extensions or files.names must name at least one file".to_owned());
        }
        if self.extraction.queries.is_empty() && self.extraction.processors.is_empty() {
            return Err("extraction.queries must list at least one query file".to_owned());
        }
        if let Some(unknown) = self
            .extraction
            .processors
            .iter()
            .find(|name| !super::processors::names().any(|known| known == name.as_str()))
        {
            return Err(format!("unknown processor {unknown:?}"));
        }
        if let Some(pattern) = &self.conventions.constant_name {
            regex::Regex::new(pattern)
                .map_err(|error| format!("conventions.constantName: {error}"))?;
        }
        self.tests.validate()?;
        let mut seen: BTreeMap<&str, ()> = BTreeMap::new();
        for variant in &self.grammar.variants {
            for extension in &variant.extensions {
                if seen.insert(extension, ()).is_some() {
                    return Err(format!(
                        "extension {extension:?} is in two grammar variants"
                    ));
                }
            }
        }
        Ok(())
    }
}
