//! The values the workspace takes and gives: edits, changes, diagnostics and the syntax tree.

use super::*;

#[derive(Debug)]
pub enum WorkspaceError {
    NotADirectory(PathBuf),
    UnknownFile(String),
    InvalidEdit(String),
    /// The text changed since the caller read it.
    Conflict(String),
    /// The node has no source of its own to edit (a folder, an external symbol).
    NotEditable(String),
    Io(String),
    Other(String),
}

impl fmt::Display for WorkspaceError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotADirectory(path) => write!(formatter, "{} is not a directory", path.display()),
            Self::UnknownFile(rel) => write!(formatter, "unknown file {rel:?}"),
            Self::InvalidEdit(message)
            | Self::Conflict(message)
            | Self::NotEditable(message)
            | Self::Io(message)
            | Self::Other(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for WorkspaceError {}

impl From<anyhow::Error> for WorkspaceError {
    fn from(error: anyhow::Error) -> Self {
        Self::Other(format!("{error:#}"))
    }
}

/// Replaces the bytes `start..end` of a file by `text`. Offsets are UTF-8 byte offsets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TextEdit {
    pub start: usize,
    pub end: usize,
    pub text: String,
}

/// An edge without its weight: what identifies it in a graph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EdgeRef {
    pub source: String,
    pub target: String,
    pub kind: EdgeKind,
}

/// What changed between two versions of a graph; applying it to the older one gives the newer one.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphDelta {
    /// Nodes that are new or differ from before.
    pub nodes: Vec<Node>,
    pub removed_nodes: Vec<String>,
    /// Edges that are new or differ from before.
    pub edges: Vec<Edge>,
    pub removed_edges: Vec<EdgeRef>,
}

impl GraphDelta {
    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty()
            && self.removed_nodes.is_empty()
            && self.edges.is_empty()
            && self.removed_edges.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// Increases with every change of the workspace.
    pub revision: u64,
    /// Files, relative to the root, whose text changed.
    pub files: Vec<String>,
    pub delta: GraphDelta,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub path: String,
    pub lang: &'static str,
    pub module: String,
    pub lines: u32,
    pub bytes: usize,
}

/// The source of a node of the graph: the lines it spans in its file, as bytes and as text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeSource {
    pub id: String,
    pub kind: NodeKind,
    pub path: String,
    pub lang: &'static str,
    /// UTF-8 byte range of whole lines, trailing newline included.
    pub start: usize,
    pub end: usize,
    pub start_line: u32,
    pub end_line: u32,
    pub text: String,
}

/// A syntax problem found by the parser.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Diagnostic {
    /// One-based.
    pub line: usize,
    pub column: usize,
    pub message: String,
    /// The source line, to show the problem in context.
    pub snippet: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Position {
    pub row: usize,
    pub column: usize,
    pub byte: usize,
}

/// A node of the concrete syntax tree, with every token and the whitespace-free structure of the file.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CstNode {
    pub kind: &'static str,
    pub named: bool,
    /// Name of the field of the parent this node fills (`name`, `body`...).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<&'static str>,
    pub start: Position,
    pub end: Position,
    /// The source text of a leaf, shortened when long.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// True for a syntax error or a missing token.
    #[serde(skip_serializing_if = "is_false")]
    pub error: bool,
    /// True when children exist but were left out because of the depth limit.
    #[serde(skip_serializing_if = "is_false")]
    pub truncated: bool,
    pub children: Vec<CstNode>,
}

fn is_false(value: &bool) -> bool {
    !*value
}
