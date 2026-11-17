//! Recovery of SQL scripts whose prose or stray text hides the statements that follow it.

use regex::Regex;
use std::sync::LazyLock;
use tree_sitter::{Node, Tree};

static STATEMENT_START: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?i)^\s*(select|insert|update|delete|create|alter|drop|truncate)\b|^\s*with\s+(recursive\s+)?[\w"`]+\s*(\([^)]*\)\s*)?as\b"#,
    )
    .expect("valid statement start pattern")
});

fn is_comment(line: &str) -> bool {
    let line = line.trim_start();
    line.starts_with("--")
        || line.starts_with("/*")
        || line.starts_with('*')
        || line.starts_with('#')
}

/// A foreign key target the grammar reads apart from its statement: kept, the script handles it.
fn is_late_reference(node: Node<'_>) -> bool {
    node.child(0)
        .is_some_and(|first| first.kind() == "keyword_references")
}

fn root_errors(tree: &Tree) -> Vec<Node<'_>> {
    let root = tree.root_node();
    let mut cursor = root.walk();
    root.children(&mut cursor)
        .filter(|child| child.kind() == "ERROR")
        .collect()
}

/// Number of top-level syntax errors of a tree.
pub fn errors(tree: &Tree) -> usize {
    root_errors(tree).len()
}

/// The source with the prose lines that precede a statement inside an error blanked out, if any was found.
/// Offsets are preserved: newlines stay, other bytes become spaces.
pub fn blanked(source: &[u8], tree: &Tree) -> Option<Vec<u8>> {
    let mut out = source.to_vec();
    let mut changed = false;
    for error in root_errors(tree)
        .into_iter()
        .filter(|e| !is_late_reference(*e))
    {
        let text = &source[error.start_byte()..error.end_byte()];
        let text = String::from_utf8_lossy(text);
        let mut offset = error.start_byte();
        let mut pending: Vec<(usize, usize)> = Vec::new();
        for line in text.split_inclusive('\n') {
            let body = line.trim_end_matches(['\n', '\r']);
            if STATEMENT_START.is_match(body) {
                for (start, end) in pending.drain(..) {
                    out[start..end].fill(b' ');
                    changed = true;
                }
                break;
            }
            if !body.trim().is_empty() && !is_comment(body) {
                pending.push((offset, offset + body.len()));
            }
            offset += line.len();
        }
    }
    changed.then_some(out)
}
