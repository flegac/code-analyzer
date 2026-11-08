//! What the rules look at: the graph indexed by who uses whom and what holds what, left to the code worth judging.

use std::collections::HashMap;

use crate::graph::{AttrValue, CodeGraph, Confidence, Edge, EdgeKind, Node, NodeKind, Origin};

#[derive(Debug, Clone, Copy, Default)]
pub struct AuditOptions {
    /// Whether the nodes of libraries are audited too.
    pub external: bool,
    /// Whether the tests (folders, spec files) are audited too.
    pub tests: bool,
}

pub struct Context<'g> {
    pub graph: &'g CodeGraph,
    active: Vec<bool>,
    index: HashMap<&'g str, usize>,
    parents: Vec<Option<usize>>,
    /// The links that are a use (not the hierarchy), certain, between nodes of the audit, by index in `graph.edges`.
    uses: Vec<usize>,
    out: Vec<Vec<usize>>,
    inn: Vec<Vec<usize>>,
    members: Vec<Vec<usize>>,
}

impl<'g> Context<'g> {
    /// Libraries and tests are left out by default: nobody owns the first, and the second are not design.
    /// Links guessed from a name alone are left out too: a rule should not judge on a guess.
    pub fn new(graph: &'g CodeGraph, options: AuditOptions) -> Self {
        let index: HashMap<&str, usize> = graph
            .nodes
            .iter()
            .enumerate()
            .map(|(position, node)| (node.id.as_str(), position))
            .collect();
        let parents: Vec<Option<usize>> = graph
            .nodes
            .iter()
            .map(|node| {
                node.parent
                    .as_deref()
                    .and_then(|parent| index.get(parent).copied())
            })
            .collect();
        let own_test = test_flags(&graph.nodes);
        let active: Vec<bool> = graph
            .nodes
            .iter()
            .enumerate()
            .map(|(position, node)| {
                (options.external || node.origin != Origin::External)
                    && (options.tests || !within(&parents, &own_test, position))
            })
            .collect();
        let mut members = vec![Vec::new(); graph.nodes.len()];
        for (position, parent) in parents.iter().enumerate() {
            if let Some(parent) = parent
                && active[position]
            {
                members[*parent].push(position);
            }
        }
        let mut uses = Vec::new();
        let mut out = vec![Vec::new(); graph.nodes.len()];
        let mut inn = vec![Vec::new(); graph.nodes.len()];
        for (position, edge) in graph.edges.iter().enumerate() {
            if edge.kind == EdgeKind::Contains || edge.confidence == Confidence::Heuristic {
                continue;
            }
            let (Some(&source), Some(&target)) = (
                index.get(edge.source.as_str()),
                index.get(edge.target.as_str()),
            ) else {
                continue;
            };
            if !active[source] || !active[target] {
                continue;
            }
            uses.push(position);
            out[source].push(position);
            inn[target].push(position);
        }
        Self {
            graph,
            active,
            index,
            parents,
            uses,
            out,
            inn,
            members,
        }
    }

    pub fn node(&self, position: usize) -> &Node {
        &self.graph.nodes[position]
    }

    /// The positions of the nodes of the audit.
    pub fn nodes(&self) -> impl Iterator<Item = usize> + '_ {
        (0..self.graph.nodes.len()).filter(|&position| self.active[position])
    }

    /// Whether the node is one the audit judges (not a library, not a test unless asked).
    pub fn audited(&self, node: usize) -> bool {
        self.active[node]
    }

    pub fn position(&self, id: &str) -> Option<usize> {
        self.index.get(id).copied()
    }

    pub fn uses(&self) -> impl Iterator<Item = &Edge> + '_ {
        self.uses
            .iter()
            .map(|&position| &self.graph.edges[position])
    }

    pub fn out(&self, node: usize, kinds: &[EdgeKind]) -> impl Iterator<Item = &Edge> + '_ {
        let kinds = kinds.to_vec();
        self.out[node]
            .iter()
            .map(|&position| &self.graph.edges[position])
            .filter(move |edge| kinds.is_empty() || kinds.contains(&edge.kind))
    }

    pub fn inn(&self, node: usize, kinds: &[EdgeKind]) -> impl Iterator<Item = &Edge> + '_ {
        let kinds = kinds.to_vec();
        self.inn[node]
            .iter()
            .map(|&position| &self.graph.edges[position])
            .filter(move |edge| kinds.is_empty() || kinds.contains(&edge.kind))
    }

    /// The nodes of the audit the node holds, one level down.
    pub fn members(&self, node: usize) -> &[usize] {
        &self.members[node]
    }

    pub fn kind(&self, node: usize) -> NodeKind {
        self.graph.nodes[node].kind
    }

    pub fn is_data(&self, node: usize) -> bool {
        self.kind(node).is_data()
    }

    pub fn is_operation(&self, node: usize) -> bool {
        self.kind(node).is_transformation()
    }

    /// Whether `ancestor` holds `node`, at any depth.
    pub fn holds(&self, ancestor: usize, node: usize) -> bool {
        let mut current = self.parents[node];
        while let Some(parent) = current {
            if parent == ancestor {
                return true;
            }
            current = self.parents[parent];
        }
        false
    }

    /// Whether one of the two holds the other.
    pub fn nested(&self, a: usize, b: usize) -> bool {
        self.holds(a, b) || self.holds(b, a)
    }

    fn nearest(&self, node: usize, wanted: impl Fn(NodeKind) -> bool) -> Option<usize> {
        let mut current = Some(node);
        while let Some(position) = current {
            if wanted(self.kind(position)) {
                return Some(position);
            }
            current = self.parents[position];
        }
        None
    }

    /// The file a node is written in (the node itself for a file).
    pub fn file_of(&self, node: usize) -> Option<usize> {
        self.nearest(node, |kind| kind == NodeKind::Module)
    }

    /// The folders around the file of a node, the outermost first.
    pub fn folders_of(&self, node: usize) -> Vec<usize> {
        let Some(file) = self.file_of(node) else {
            return Vec::new();
        };
        let mut folders = Vec::new();
        let mut current = self.parents[file];
        while let Some(parent) = current {
            if self.kind(parent) == NodeKind::Package {
                folders.push(parent);
            }
            current = self.parents[parent];
        }
        folders.reverse();
        folders
    }

    /// The two folders side by side that hold two nodes, with the folder that holds both (none at the top): `None` when
    /// the nodes are in the same folder, or one folder holds the other.
    pub fn siblings_between(&self, a: usize, b: usize) -> Option<(Option<usize>, usize, usize)> {
        let (a, b) = (self.folders_of(a), self.folders_of(b));
        let shared = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
        let (&from, &to) = (a.get(shared)?, b.get(shared)?);
        Some((shared.checked_sub(1).map(|above| a[above]), from, to))
    }

    /// What a node belongs to: its class, interface or enum, else its file.
    pub fn home(&self, node: usize) -> usize {
        let above = self.parents[node];
        above
            .and_then(|parent| self.nearest(parent, NodeKind::is_type))
            .or_else(|| self.file_of(node))
            .unwrap_or(node)
    }

    /// The node as a person says it: the file, or the path of the member in its file (`Type/member`).
    pub fn short(&self, node: usize) -> String {
        let data = self.node(node);
        match data.kind {
            NodeKind::Module | NodeKind::Package => data
                .loc
                .as_ref()
                .map_or_else(|| data.id.clone(), |loc| loc.file.clone()),
            _ => data
                .id
                .split_once("::")
                .map_or_else(|| data.id.clone(), |(_, path)| path.to_owned()),
        }
    }

    /// Where the node is in the code: `file:first-last`.
    pub fn place(&self, node: usize) -> Option<String> {
        let loc = self.node(node).loc.as_ref()?;
        Some(if loc.end_line > loc.line {
            format!("{}:{}-{}", loc.file, loc.line, loc.end_line)
        } else {
            format!("{}:{}", loc.file, loc.line)
        })
    }

    /// How many lines the node spans.
    pub fn lines(&self, node: usize) -> u32 {
        self.node(node)
            .loc
            .as_ref()
            .map_or(0, |loc| loc.end_line.saturating_sub(loc.line) + 1)
    }
}

/// Whether the node is, or is held by, a test.
fn within(parents: &[Option<usize>], own_test: &[bool], node: usize) -> bool {
    let mut current = Some(node);
    while let Some(position) = current {
        if own_test[position] {
            return true;
        }
        current = parents[position];
    }
    false
}

/// Marks tests: by name or path, by the parser's `test` attribute, and whatever the source lines of a marked node
/// hold (flattened inline modules leave their members outside the marked node's subtree).
fn test_flags(nodes: &[Node]) -> Vec<bool> {
    let mut flags: Vec<bool> = nodes.iter().map(is_test).collect();
    let marked: Vec<(&str, u32, u32)> = nodes
        .iter()
        .zip(&flags)
        .filter(|(node, flag)| **flag && node.attrs.contains_key("test"))
        .filter_map(|(node, _)| node.loc.as_ref())
        .map(|loc| (loc.file.as_str(), loc.line, loc.end_line))
        .collect();
    for (node, flag) in nodes.iter().zip(&mut flags) {
        let Some(loc) = node.loc.as_ref() else {
            continue;
        };
        *flag |= marked.iter().any(|(file, line, end)| {
            *file == loc.file && *line <= loc.line && loc.end_line <= *end
        });
    }
    flags
}

fn is_test(node: &Node) -> bool {
    if node.attrs.get("test") == Some(&AttrValue::Bool(true)) {
        return true;
    }
    if matches!(node.kind, NodeKind::Module | NodeKind::Package)
        && matches!(node.name.as_str(), "tests" | "test")
    {
        return true;
    }
    node.loc.as_ref().is_some_and(|loc| is_test_path(&loc.file))
}

fn is_test_path(file: &str) -> bool {
    let path = file.replace('\\', "/");
    let mut parts = path.rsplit('/');
    let name = parts.next().unwrap_or_default();
    parts.any(|folder| {
        matches!(
            folder,
            "tests" | "test" | "__tests__" | "fixtures" | "testdata"
        )
    }) || name.contains(".spec.")
        || name.contains(".test.")
        || name.starts_with("test_")
        || name.ends_with("_test.py")
        || name.ends_with("_test.rs")
        || name.ends_with("_test.go")
}
