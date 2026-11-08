//! The graph of the cached files, what changed between two of them, and the writing of files.

use super::*;

/// The graph of the cached files; files whose module id is already taken are left out.
pub(super) fn build(
    root: &Path,
    name: &str,
    files: &BTreeMap<String, Buffer>,
    scip: Option<&ScipIndex>,
    revision: Option<String>,
) -> (CodeGraph, usize) {
    let mut seen = BTreeSet::new();
    let mut facts = Vec::new();
    let mut written = Mentions::new();
    let mut duplicated = 0;
    for buffer in files.values() {
        if seen.insert(buffer.facts.module.clone()) {
            facts.push(buffer.facts.clone());
            mentions::merge(&mut written, buffer.mentions.clone());
        } else {
            duplicated += 1;
        }
    }
    let languages: BTreeSet<&str> = facts.iter().map(|file| file.lang.name()).collect();
    let meta = meta_for(root, name, &languages, revision);
    let mut graph = resolve::build_graph(&facts, scip, meta);
    Projects::detect(root, name, &facts).assign(&mut graph);
    mentions::annotate(&mut graph, &written);
    (graph, duplicated)
}

pub(super) fn diff_graphs(old: &CodeGraph, new: &CodeGraph) -> GraphDelta {
    let old_nodes: HashMap<&str, &Node> = old.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let new_ids: BTreeSet<&str> = new.nodes.iter().map(|n| n.id.as_str()).collect();
    let key = |edge: &Edge| (edge.source.clone(), edge.target.clone(), edge.kind);
    let old_edges: HashMap<_, &Edge> = old.edges.iter().map(|e| (key(e), e)).collect();
    let new_keys: BTreeSet<_> = new.edges.iter().map(key).collect();

    GraphDelta {
        nodes: new
            .nodes
            .iter()
            .filter(|node| old_nodes.get(node.id.as_str()) != Some(node))
            .cloned()
            .collect(),
        removed_nodes: old
            .nodes
            .iter()
            .filter(|node| !new_ids.contains(node.id.as_str()))
            .map(|node| node.id.clone())
            .collect(),
        edges: new
            .edges
            .iter()
            .filter(|edge| old_edges.get(&key(edge)) != Some(edge))
            .cloned()
            .collect(),
        removed_edges: old
            .edges
            .iter()
            .filter(|edge| !new_keys.contains(&key(edge)))
            .map(|edge| EdgeRef {
                source: edge.source.clone(),
                target: edge.target.clone(),
                kind: edge.kind,
            })
            .collect(),
    }
}

pub(super) fn cst_node(cursor: &mut TreeCursor<'_>, source: &str, depth_left: usize) -> CstNode {
    let node = cursor.node();
    let field = cursor.field_name();
    let mut children = Vec::new();
    if depth_left > 0 && cursor.goto_first_child() {
        loop {
            children.push(cst_node(cursor, source, depth_left - 1));
            if !cursor.goto_next_sibling() {
                break;
            }
        }
        cursor.goto_parent();
    }
    let is_leaf = node.child_count() == 0;
    let position = |point: Point, byte: usize| Position {
        row: point.row,
        column: point.column,
        byte,
    };
    CstNode {
        kind: node.kind(),
        named: node.is_named(),
        field,
        start: position(node.start_position(), node.start_byte()),
        end: position(node.end_position(), node.end_byte()),
        text: is_leaf
            .then(|| source.get(node.byte_range()))
            .flatten()
            .map(|text| text.chars().take(MAX_TEXT_PREVIEW).collect()),
        error: node.is_error() || node.is_missing(),
        truncated: depth_left == 0 && !is_leaf,
        children,
    }
}

/// Writes next to the file then renames over it, so a reader never sees half a file.
pub(super) fn write_atomically(path: &Path, text: &str) -> Result<(), WorkspaceError> {
    let io = |error: std::io::Error| WorkspaceError::Io(format!("{}: {error}", path.display()));
    let mut temporary = path.as_os_str().to_owned();
    temporary.push(format!(".{}.tmp", std::process::id()));
    let temporary = PathBuf::from(temporary);
    fs::write(&temporary, text).map_err(io)?;
    fs::rename(&temporary, path).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        io(error)
    })
}
