//! The language server a plugin can start.

use super::*;

/// Language Server Protocol side of a language: the identifiers a client sends, and the server to run.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lsp {
    /// `languageId` of `textDocument/didOpen`.
    pub language_id: String,
    /// `DocumentSelector` the server registers for.
    #[serde(default)]
    pub document_selector: Vec<DocumentFilter>,
    #[serde(default)]
    pub server: Option<LspServer>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocumentFilter {
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub scheme: Option<String>,
    /// A glob such as `**/*.java`.
    #[serde(default)]
    pub pattern: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LspServer {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// `stdio` (default), `socket` or `pipe`.
    #[serde(default = "stdio")]
    pub transport: String,
    #[serde(default)]
    pub initialization_options: Value,
}

pub(super) fn stdio() -> String {
    "stdio".to_owned()
}
