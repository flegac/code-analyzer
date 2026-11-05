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
use crate::projects::Projects;
use crate::scip::ScipIndex;
use crate::walk::{self, SourceFile, WalkFilter};
use crate::{Options, Stats, git_revision, load_scip, meta_for, resolve};

const MAX_TEXT_PREVIEW: usize = 80;
const MAX_DIAGNOSTICS: usize = 20;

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

struct Buffer {
    lang: Lang,
    text: String,
    tree: Tree,
    facts: FileFacts,
}

impl Buffer {
    fn parse_new(root: &Path, rel: &str, lang: Lang, text: String) -> Option<Self> {
        let tree = lang.parse(rel, text.as_bytes(), None)?;
        let facts = lang.facts_of(rel, text.as_bytes(), root, &tree);
        Some(Self {
            lang,
            text,
            tree,
            facts,
        })
    }

    fn read(root: &Path, file: &SourceFile) -> Option<Self> {
        let text = fs::read_to_string(&file.path).ok()?;
        Self::parse_new(root, &file.rel, file.lang, text)
    }

    /// Applies the edits, tells the tree what moved, and reparses from the old tree.
    fn apply(&mut self, root: &Path, rel: &str, edits: &[TextEdit]) -> Result<(), WorkspaceError> {
        let ordered = validate_edits(&self.text, rel, edits)?;

        // last edit first: the offsets of the earlier ones stay valid
        for edit in ordered.into_iter().rev() {
            let input = input_edit(&self.text, edit);
            self.tree.edit(&input);
            self.text.replace_range(edit.start..edit.end, &edit.text);
        }

        let tree = self
            .lang
            .parse(rel, self.text.as_bytes(), Some(&self.tree))
            .ok_or_else(|| WorkspaceError::Other(format!("cannot parse {rel:?}")))?;
        self.facts = self.lang.facts_of(rel, self.text.as_bytes(), root, &tree);
        self.tree = tree;
        Ok(())
    }

    /// Takes `text` as the new content, as one edit covering what differs.
    fn replace(&mut self, root: &Path, rel: &str, text: &str) -> Result<(), WorkspaceError> {
        self.apply(root, rel, &[diff(&self.text, text)])
    }
}

fn validate_edits<'a>(
    text: &str,
    rel: &str,
    edits: &'a [TextEdit],
) -> Result<Vec<&'a TextEdit>, WorkspaceError> {
    let mut ordered: Vec<&TextEdit> = edits.iter().collect();
    ordered.sort_by_key(|edit| (edit.start, edit.end));
    let mut previous_end = 0;
    for edit in &ordered {
        let valid = edit.start <= edit.end
            && edit.end <= text.len()
            && text.is_char_boundary(edit.start)
            && text.is_char_boundary(edit.end)
            && edit.start >= previous_end;
        if !valid {
            return Err(WorkspaceError::InvalidEdit(format!(
                "edit {}..{} does not fit in {rel:?} ({} bytes), overlaps another one or cuts a character",
                edit.start,
                edit.end,
                text.len()
            )));
        }
        previous_end = edit.end;
    }
    Ok(ordered)
}

/// `text` with the edits applied, without touching the original.
fn apply_edits(text: &str, rel: &str, edits: &[TextEdit]) -> Result<String, WorkspaceError> {
    let ordered = validate_edits(text, rel, edits)?;
    let mut result = text.to_owned();
    for edit in ordered.into_iter().rev() {
        result.replace_range(edit.start..edit.end, &edit.text);
    }
    Ok(result)
}

/// Byte range of the lines `first..=last` (one-based), trailing newline included.
fn line_range(text: &str, first: u32, last: u32) -> (usize, usize) {
    let mut starts = vec![0];
    starts.extend(text.match_indices('\n').map(|(at, _)| at + 1));
    let start = starts
        .get(first.saturating_sub(1) as usize)
        .copied()
        .unwrap_or(text.len());
    let end = starts.get(last as usize).copied().unwrap_or(text.len());
    (start, end.max(start))
}

fn diagnostics(tree: &Tree, text: &str) -> Vec<Diagnostic> {
    let mut found = Vec::new();
    let mut cursor = tree.walk();
    collect_problems(&mut cursor, text, &mut found);
    found
}

fn collect_problems(cursor: &mut TreeCursor<'_>, text: &str, found: &mut Vec<Diagnostic>) {
    let node = cursor.node();
    if found.len() >= MAX_DIAGNOSTICS || !node.has_error() {
        return;
    }
    if node.is_missing() || node.is_error() {
        let start = node.start_position();
        found.push(Diagnostic {
            line: start.row + 1,
            column: start.column + 1,
            message: if node.is_missing() {
                format!("missing {}", node.kind())
            } else {
                "syntax error".to_owned()
            },
            snippet: text.lines().nth(start.row).unwrap_or_default().to_owned(),
        });
        // an error node holds its own symptoms: one report is enough
        if node.is_error() {
            return;
        }
    }
    if cursor.goto_first_child() {
        loop {
            collect_problems(cursor, text, found);
            if !cursor.goto_next_sibling() {
                break;
            }
        }
        cursor.goto_parent();
    }
}

/// The smallest single edit turning `old` into `new`.
fn diff(old: &str, new: &str) -> TextEdit {
    let common = old
        .bytes()
        .zip(new.bytes())
        .take_while(|(a, b)| a == b)
        .count();
    let mut start = common;
    while !old.is_char_boundary(start) || !new.is_char_boundary(start) {
        start -= 1;
    }
    let shortest = old.len().min(new.len()) - start;
    let mut suffix = old
        .bytes()
        .rev()
        .zip(new.bytes().rev())
        .take(shortest)
        .take_while(|(a, b)| a == b)
        .count();
    while !old.is_char_boundary(old.len() - suffix) || !new.is_char_boundary(new.len() - suffix) {
        suffix -= 1;
    }
    TextEdit {
        start,
        end: old.len() - suffix,
        text: new[start..new.len() - suffix].to_owned(),
    }
}

fn point_at(text: &str, byte: usize) -> Point {
    let before = &text.as_bytes()[..byte];
    let row = before.iter().filter(|&&b| b == b'\n').count();
    let column = before.iter().rev().take_while(|&&b| b != b'\n').count();
    Point { row, column }
}

fn advance(from: Point, inserted: &str) -> Point {
    match inserted.rfind('\n') {
        Some(last) => Point {
            row: from.row + inserted.bytes().filter(|&b| b == b'\n').count(),
            column: inserted.len() - last - 1,
        },
        None => Point {
            row: from.row,
            column: from.column + inserted.len(),
        },
    }
}

fn input_edit(text: &str, edit: &TextEdit) -> InputEdit {
    let start_position = point_at(text, edit.start);
    InputEdit {
        start_byte: edit.start,
        old_end_byte: edit.end,
        new_end_byte: edit.start + edit.text.len(),
        start_position,
        old_end_position: point_at(text, edit.end),
        new_end_position: advance(start_position, &edit.text),
    }
}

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
        stats.scip_occurrences = scip.as_ref().map_or(0, ScipIndex::occurrence_count);
        let git_revision = git_revision(root);
        let filter = WalkFilter::new(root, &options.walk)?;

        let (graph, duplicated) = build(root, name, &files, scip.as_ref(), git_revision.clone());
        stats.files = files.len() - duplicated;
        stats.duplicated_modules = duplicated;
        stats.nodes = graph.nodes.len();
        stats.edges = graph.edges.len();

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
        self.stats.files = self.files.len() - duplicated;
        self.stats.duplicated_modules = duplicated;
        self.stats.nodes = graph.nodes.len();
        self.stats.edges = graph.edges.len();
        self.graph = graph;
        self.revision += 1;
        Change {
            revision: self.revision,
            files,
            delta,
        }
    }
}

/// The graph of the cached files; files whose module id is already taken are left out.
fn build(
    root: &Path,
    name: &str,
    files: &BTreeMap<String, Buffer>,
    scip: Option<&ScipIndex>,
    revision: Option<String>,
) -> (CodeGraph, usize) {
    let mut seen = BTreeSet::new();
    let mut facts = Vec::new();
    let mut duplicated = 0;
    for buffer in files.values() {
        if seen.insert(buffer.facts.module.clone()) {
            facts.push(buffer.facts.clone());
        } else {
            duplicated += 1;
        }
    }
    let languages: BTreeSet<&str> = facts.iter().map(|file| file.lang.name()).collect();
    let meta = meta_for(root, name, &languages, revision);
    let mut graph = resolve::build_graph(&facts, scip, meta);
    Projects::detect(root, name, &facts).assign(&mut graph);
    (graph, duplicated)
}

fn diff_graphs(old: &CodeGraph, new: &CodeGraph) -> GraphDelta {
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

fn cst_node(cursor: &mut TreeCursor<'_>, source: &str, depth_left: usize) -> CstNode {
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
fn write_atomically(path: &Path, text: &str) -> Result<(), WorkspaceError> {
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

#[cfg(test)]
mod tests {
    use crate::walk::WalkOptions;

    use super::*;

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

    const MODEL: &str = "class Counter:\n    def __init__(self):\n        self.value = 0\n\n    def bump(self):\n        self.value += 1\n";
    const APP: &str = "from pkg.model import Counter\n\ndef main():\n    counter = Counter()\n    counter.bump()\n";

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("pkg")).unwrap();
        fs::write(dir.path().join("pkg/model.py"), MODEL).unwrap();
        fs::write(dir.path().join("pkg/app.py"), APP).unwrap();
        dir
    }

    /// Nodes and edges, without the metadata that changes with every build.
    fn content(graph: &CodeGraph) -> (Vec<Node>, Vec<Edge>) {
        (graph.nodes.clone(), graph.edges.clone())
    }

    #[test]
    fn diff_finds_the_smallest_edit() {
        let edit = diff("let a = 1;\n", "let a = 42;\n");

        assert_eq!(
            edit,
            TextEdit {
                start: 8,
                end: 9,
                text: "42".into()
            }
        );
        assert_eq!(
            diff("same", "same"),
            TextEdit {
                start: 4,
                end: 4,
                text: String::new()
            }
        );
        let accents = diff("é1", "é2");
        assert_eq!(
            (accents.start, accents.end, accents.text.as_str()),
            (2, 3, "2")
        );
    }

    #[test]
    fn a_change_on_disk_gives_the_same_graph_as_a_full_parse() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
        let before = workspace.graph().clone();
        let changed = MODEL.replace(
            "def bump",
            "def reset(self):\n        self.value = 0\n\n    def bump",
        );
        fs::write(dir.path().join("pkg/model.py"), &changed).unwrap();

        let change = workspace
            .refresh(&[dir.path().join("pkg/model.py")])
            .unwrap()
            .expect("the file changed");

        let fresh = crate::analyze(dir.path(), "demo", &options()).unwrap().0;
        assert_eq!(content(workspace.graph()), content(&fresh));
        assert_eq!(change.revision, 1);
        assert_eq!(change.files, ["pkg/model.py"]);
        assert!(
            change
                .delta
                .nodes
                .iter()
                .any(|node| node.id == "pkg.model::Counter/reset")
        );
        assert!(change.delta.removed_nodes.is_empty());
        assert_ne!(content(&before), content(workspace.graph()));
    }

    #[test]
    fn an_untouched_file_gives_no_change() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

        let change = workspace
            .refresh(&[dir.path().join("pkg/model.py")])
            .unwrap();

        assert!(change.is_none());
        assert_eq!(workspace.revision(), 0);
    }

    #[test]
    fn creating_and_removing_files_updates_the_graph() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

        fs::write(dir.path().join("pkg/extra.py"), "LIMIT = 3\n").unwrap();
        let added = workspace
            .refresh(&[dir.path().join("pkg/extra.py")])
            .unwrap()
            .unwrap();
        assert!(
            added
                .delta
                .nodes
                .iter()
                .any(|node| node.id == "pkg.extra::LIMIT")
        );

        fs::remove_file(dir.path().join("pkg/extra.py")).unwrap();
        let removed = workspace
            .refresh(&[dir.path().join("pkg/extra.py")])
            .unwrap()
            .unwrap();
        assert!(
            removed
                .delta
                .removed_nodes
                .contains(&"pkg.extra::LIMIT".to_owned())
        );
    }

    #[test]
    fn a_removed_folder_removes_its_files() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
        fs::remove_dir_all(dir.path().join("pkg")).unwrap();

        let change = workspace
            .refresh(&[dir.path().join("pkg")])
            .unwrap()
            .unwrap();

        assert_eq!(change.files.len(), 2);
        assert!(workspace.graph().nodes.is_empty());
    }

    #[test]
    fn ignored_files_are_left_alone() {
        let dir = project();
        fs::write(dir.path().join(".gitignore"), "generated.py\n").unwrap();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
        fs::write(dir.path().join("generated.py"), "X = 1\n").unwrap();
        fs::write(dir.path().join("notes.txt"), "hello").unwrap();

        let change = workspace
            .refresh(&[
                dir.path().join("generated.py"),
                dir.path().join("notes.txt"),
            ])
            .unwrap();

        assert!(change.is_none());
    }

    #[test]
    fn an_edit_is_applied_in_memory_and_on_disk() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
        let start = MODEL.find("self.value += 1").unwrap();

        let change = workspace
            .edit(
                "pkg/model.py",
                &[TextEdit {
                    start,
                    end: start + "self.value += 1".len(),
                    text: "pass".into(),
                }],
            )
            .unwrap();

        let on_disk = fs::read_to_string(dir.path().join("pkg/model.py")).unwrap();
        assert!(on_disk.contains("        pass\n"));
        assert_eq!(workspace.source("pkg/model.py"), Some(on_disk.as_str()));
        assert!(
            change
                .delta
                .removed_edges
                .iter()
                .any(|edge| edge.source == "pkg.model::Counter/bump"
                    && edge.target == "pkg.model::Counter/value"
                    && edge.kind == EdgeKind::Writes)
        );
        let fresh = crate::analyze(dir.path(), "demo", &options()).unwrap().0;
        assert_eq!(content(workspace.graph()), content(&fresh));
        // the watcher reporting our own write finds nothing new
        assert!(
            workspace
                .refresh(&[dir.path().join("pkg/model.py")])
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn several_edits_apply_together_and_bad_ones_are_refused() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
        let edits = [
            TextEdit {
                start: 0,
                end: 0,
                text: "# head\n".into(),
            },
            TextEdit {
                start: MODEL.len(),
                end: MODEL.len(),
                text: "# tail\n".into(),
            },
        ];

        workspace.edit("pkg/model.py", &edits).unwrap();
        let text = workspace.source("pkg/model.py").unwrap();
        assert!(text.starts_with("# head\nclass Counter") && text.ends_with("# tail\n"));

        let outside = [TextEdit {
            start: 0,
            end: 10_000,
            text: String::new(),
        }];
        assert!(matches!(
            workspace.edit("pkg/model.py", &outside),
            Err(WorkspaceError::InvalidEdit(_))
        ));
        let overlapping = [
            TextEdit {
                start: 0,
                end: 5,
                text: String::new(),
            },
            TextEdit {
                start: 3,
                end: 6,
                text: String::new(),
            },
        ];
        assert!(matches!(
            workspace.edit("pkg/model.py", &overlapping),
            Err(WorkspaceError::InvalidEdit(_))
        ));
        assert!(matches!(
            workspace.edit("pkg/nope.py", &[]),
            Err(WorkspaceError::UnknownFile(_))
        ));
    }

    #[test]
    fn creates_a_file_and_refuses_bad_paths() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

        let change = workspace
            .create("pkg/new.py", "def fresh():\n    return 1\n")
            .unwrap();

        assert!(
            change
                .delta
                .nodes
                .iter()
                .any(|node| node.id == "pkg.new::fresh")
        );
        assert!(dir.path().join("pkg/new.py").is_file());
        assert!(workspace.create("pkg/new.py", "").is_err());
        assert!(workspace.create("../escape.py", "").is_err());
        assert!(workspace.create("pkg/readme.md", "").is_err());
    }

    #[test]
    fn gives_the_source_of_a_node_and_replaces_it() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

        let bump = workspace.node_source("pkg.model::Counter/bump").unwrap();
        let file = workspace.node_source("pkg.model").unwrap();

        assert_eq!(bump.path, "pkg/model.py");
        assert_eq!((bump.start_line, bump.end_line), (5, 6));
        assert_eq!(bump.text, "    def bump(self):\n        self.value += 1\n");
        assert_eq!(file.text, MODEL);
        assert!(matches!(
            workspace.node_source("pkg"),
            Err(WorkspaceError::NotEditable(_))
        ));
        assert!(matches!(
            workspace.node_source("nope"),
            Err(WorkspaceError::NotEditable(_))
        ));

        let rewritten = "    def bump(self, by):\n        self.value += by\n";
        let change = workspace
            .replace_node("pkg.model::Counter/bump", &bump.text, rewritten)
            .unwrap();

        let on_disk = fs::read_to_string(dir.path().join("pkg/model.py")).unwrap();
        assert!(on_disk.contains("def bump(self, by):"));
        assert!(
            on_disk.contains("def __init__"),
            "the rest of the file is untouched"
        );
        assert_eq!(change.files, ["pkg/model.py"]);
        assert_eq!(
            workspace
                .node_source("pkg.model::Counter/bump")
                .unwrap()
                .text,
            rewritten
        );
    }

    #[test]
    fn a_stale_node_is_not_replaced() {
        let dir = project();
        let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
        let bump = workspace.node_source("pkg.model::Counter/bump").unwrap();
        let changed = MODEL.replace("+= 1", "+= 2");
        fs::write(dir.path().join("pkg/model.py"), &changed).unwrap();
        workspace
            .refresh(&[dir.path().join("pkg/model.py")])
            .unwrap();

        let result = workspace.replace_node("pkg.model::Counter/bump", &bump.text, "pass\n");

        assert!(matches!(result, Err(WorkspaceError::Conflict(_))));
        assert_eq!(
            fs::read_to_string(dir.path().join("pkg/model.py")).unwrap(),
            changed
        );
    }

    #[test]
    fn checks_syntax_without_changing_anything() {
        let dir = project();
        let workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
        let bump = workspace.node_source("pkg.model::Counter/bump").unwrap();
        let broken = |text: &str| {
            workspace
                .check(
                    "pkg/model.py",
                    &[TextEdit {
                        start: bump.start,
                        end: bump.end,
                        text: text.to_owned(),
                    }],
                )
                .unwrap()
        };

        assert!(broken(&bump.text).is_empty());
        let problems = broken("    def bump(self:\n        self.value += 1\n");
        assert!(!problems.is_empty());
        assert_eq!(problems[0].line, 5);
        assert!(problems[0].snippet.contains("def bump"));
        assert_eq!(workspace.source("pkg/model.py"), Some(MODEL));
        assert!(
            workspace
                .check(
                    "pkg/model.py",
                    &[TextEdit {
                        start: 0,
                        end: 9999,
                        text: String::new()
                    }]
                )
                .is_err()
        );
    }

    #[test]
    fn line_ranges_include_the_newline_and_stop_at_the_end() {
        assert_eq!(line_range("a\nbb\nccc", 2, 2), (2, 5));
        assert_eq!(line_range("a\nbb\nccc", 3, 3), (5, 8));
        assert_eq!(line_range("a\nbb\nccc", 1, 3), (0, 8));
        assert_eq!(line_range("a\n", 5, 6), (2, 2));
    }

    #[test]
    fn exposes_the_syntax_tree() {
        let dir = project();
        let workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

        let tree = workspace.cst("pkg/app.py", 64).unwrap();
        let shallow = workspace.cst("pkg/app.py", 1).unwrap();

        assert_eq!(tree.kind, "module");
        assert!(
            tree.children
                .iter()
                .any(|child| child.kind == "function_definition")
        );
        assert!(
            shallow
                .children
                .iter()
                .all(|child| child.children.is_empty())
        );
        assert!(shallow.children.iter().any(|child| child.truncated));
        assert!(workspace.cst("pkg/missing.py", 4).is_none());
        assert_eq!(workspace.files().len(), 2);
    }
}
