//! State and helpers shared by the language extractors.

use std::collections::{BTreeMap, HashSet};

use tree_sitter::Node;

use super::signature::signature_of;
use crate::facts::{Access, AccessKind, Def, FileFacts, Import, Pos};
use crate::graph::{AttrValue, NodeKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScopeKind {
    Module,
    Type,
    Function,
}

#[derive(Debug)]
struct Scope {
    /// Definition path; empty for the module.
    path: String,
    kind: ScopeKind,
}

/// Walk state: the facts being filled and the stack of enclosing definitions.
pub struct Cx<'a> {
    src: &'a [u8],
    pub facts: &'a mut FileFacts,
    scopes: Vec<Scope>,
    defined: HashSet<String>,
}

pub fn children<'t>(node: Node<'t>) -> Vec<Node<'t>> {
    (0..node.named_child_count())
        .filter_map(|index| node.named_child(index))
        .collect()
}

pub fn pos_of(node: Node<'_>) -> Pos {
    let point = node.start_position();
    Pos {
        line: point.row as u32,
        col: point.column as u32,
    }
}

impl<'a> Cx<'a> {
    pub fn new(src: &'a [u8], facts: &'a mut FileFacts) -> Self {
        let scopes = vec![Scope {
            path: String::new(),
            kind: ScopeKind::Module,
        }];
        Self {
            src,
            facts,
            scopes,
            defined: HashSet::new(),
        }
    }

    pub fn source(&self) -> &'a [u8] {
        self.src
    }

    pub fn text(&self, node: Node<'_>) -> &'a str {
        let src: &'a [u8] = self.src;
        node.utf8_text(src).unwrap_or("")
    }

    /// The source text between two byte offsets.
    pub fn slice(&self, start: usize, end: usize) -> &'a str {
        let src: &'a [u8] = self.src;
        src.get(start..end)
            .and_then(|bytes| std::str::from_utf8(bytes).ok())
            .unwrap_or("")
    }

    pub fn scope_kind(&self) -> ScopeKind {
        self.scopes
            .last()
            .map_or(ScopeKind::Module, |scope| scope.kind)
    }

    pub fn scope_path(&self) -> &str {
        self.scopes.last().map_or("", |scope| scope.path.as_str())
    }

    pub fn in_type(&self) -> bool {
        self.scope_kind() == ScopeKind::Type
    }

    /// Path of the innermost enclosing function; empty at module or type level.
    pub fn owner(&self) -> String {
        self.scopes
            .iter()
            .rev()
            .find(|scope| scope.kind == ScopeKind::Function)
            .map_or_else(String::new, |scope| scope.path.clone())
    }

    /// Path of the innermost enclosing type, if any.
    pub fn enclosing_type(&self) -> Option<String> {
        self.scopes
            .iter()
            .rev()
            .find(|scope| scope.kind == ScopeKind::Type)
            .map(|scope| scope.path.clone())
    }

    pub fn enter(&mut self, path: String, kind: ScopeKind) {
        self.scopes.push(Scope { path, kind });
    }

    pub fn leave(&mut self) {
        if self.scopes.len() > 1 {
            self.scopes.pop();
        }
    }

    /// Defines `name` in the current scope; a name defined twice keeps its first definition.
    pub fn define(
        &mut self,
        kind: NodeKind,
        name: &str,
        extent: Node<'_>,
        name_node: Node<'_>,
        attrs: BTreeMap<String, AttrValue>,
    ) -> String {
        let scope = self.scope_path().to_owned();
        self.define_in(&scope, kind, name, extent, name_node, attrs)
    }

    /// Defines a member of the definition at `parent` (empty for the module).
    pub fn define_in(
        &mut self,
        parent: &str,
        kind: NodeKind,
        name: &str,
        extent: Node<'_>,
        name_node: Node<'_>,
        mut attrs: BTreeMap<String, AttrValue>,
    ) -> String {
        let path = if parent.is_empty() {
            name.to_owned()
        } else {
            format!("{parent}/{name}")
        };
        if !self.defined.insert(path.clone()) {
            return path;
        }
        let line = extent.start_position().row as u32 + 1;
        let end_line = extent.end_position().row as u32 + 1;
        attrs.insert("lines".to_owned(), AttrValue::Number(end_line - line + 1));
        if matches!(
            kind,
            NodeKind::Function
                | NodeKind::Method
                | NodeKind::Field
                | NodeKind::Variable
                | NodeKind::Constant
        ) && let Some(signature) = signature_of(self.facts.lang, kind, self.src, extent)
        {
            attrs
                .entry("signature".to_owned())
                .or_insert(AttrValue::Text(signature));
        }
        if matches!(kind, NodeKind::Class | NodeKind::Interface | NodeKind::Enum) {
            attrs
                .entry("declared".to_owned())
                .or_insert_with(|| AttrValue::Text(declaration_keyword(extent.kind())));
        }
        self.facts.add_def(Def {
            path: path.clone(),
            kind,
            name: name.to_owned(),
            parent: (!parent.is_empty()).then(|| parent.to_owned()),
            line,
            end_line,
            name_pos: pos_of(name_node),
            attrs,
        });
        path
    }

    pub fn access(&mut self, chain: Vec<String>, kind: AccessKind, pos: Pos) {
        if chain.is_empty() {
            return;
        }
        let owner = self.owner();
        self.facts.add_access(Access {
            owner,
            chain,
            kind,
            pos,
        });
    }

    /// Records a name bound inside the current function (parameter, assignment, loop variable).
    pub fn bind_local(&mut self, name: &str) {
        if name.is_empty() || self.facts.lang.is_self_name(name) {
            return;
        }
        let owner = self.owner();
        self.facts.bind_local(owner, name);
    }

    pub fn import(&mut self, import: Import) {
        self.facts.add_import(import);
    }

    /// `self.x = ...` / `this.x = ...` inside a method declares the field `x` of the enclosing type.
    pub fn declare_field_from_assignment(
        &mut self,
        chain: &[String],
        target: Node<'_>,
        name_node: Node<'_>,
    ) {
        if chain.len() != 2 || !self.facts.lang.is_self_name(&chain[0]) {
            return;
        }
        let Some(owner_type) = self.enclosing_type() else {
            return;
        };
        self.define_in(
            &owner_type,
            NodeKind::Field,
            &chain[1],
            target,
            name_node,
            BTreeMap::new(),
        );
    }
}

/// What a language calls the declaration of a type, from the syntax node that declares it:
/// `struct_item` is a `struct`, `trait_item` a `trait`, `class_declaration` a `class`, `create_table` a `table`.
fn declaration_keyword(syntax_kind: &str) -> String {
    const SUFFIXES: [&str; 5] = [
        "_item",
        "_declaration",
        "_definition",
        "_specifier",
        "_statement",
    ];
    let stem = SUFFIXES
        .iter()
        .find_map(|suffix| syntax_kind.strip_suffix(suffix))
        .unwrap_or(syntax_kind);
    stem.strip_prefix("create_")
        .unwrap_or(stem)
        .replace('_', " ")
}

#[cfg(test)]
mod declaration_tests {
    use super::declaration_keyword;

    #[test]
    fn names_the_declaration_after_its_syntax() {
        assert_eq!(declaration_keyword("struct_item"), "struct");
        assert_eq!(declaration_keyword("trait_item"), "trait");
        assert_eq!(declaration_keyword("class_declaration"), "class");
        assert_eq!(
            declaration_keyword("abstract_class_declaration"),
            "abstract class"
        );
        assert_eq!(declaration_keyword("class_definition"), "class");
        assert_eq!(declaration_keyword("union_specifier"), "union");
        assert_eq!(declaration_keyword("create_table"), "table");
    }
}
