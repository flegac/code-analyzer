//! State and helpers shared by the language extractors.

use std::collections::{BTreeMap, HashSet};

use tree_sitter::Node;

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

    pub fn text(&self, node: Node<'_>) -> &'a str {
        let src: &'a [u8] = self.src;
        node.utf8_text(src).unwrap_or("")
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
        self.facts.defs.push(Def {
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
        self.facts.accesses.push(Access {
            owner,
            chain,
            kind,
            pos,
        });
    }

    /// Records a name bound inside the current function (parameter, assignment, loop variable).
    pub fn bind_local(&mut self, name: &str) {
        if name.is_empty() || self.facts.lang.self_names().contains(&name) {
            return;
        }
        let owner = self.owner();
        self.facts
            .locals
            .entry(owner)
            .or_default()
            .insert(name.to_owned());
    }

    pub fn import(&mut self, import: Import) {
        self.facts.imports.push(import);
    }

    /// `self.x = ...` / `this.x = ...` inside a method declares the field `x` of the enclosing type.
    pub fn declare_field_from_assignment(
        &mut self,
        chain: &[String],
        target: Node<'_>,
        name_node: Node<'_>,
    ) {
        if chain.len() != 2 || !self.facts.lang.self_names().contains(&chain[0].as_str()) {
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

/// `flavor` attribute of a type definition (`class`, `struct`, `trait`...).
pub fn flavor(name: &str) -> BTreeMap<String, AttrValue> {
    BTreeMap::from([("flavor".to_owned(), AttrValue::Text(name.to_owned()))])
}

/// `constant: true` for constants.
pub fn constant() -> BTreeMap<String, AttrValue> {
    BTreeMap::from([("constant".to_owned(), AttrValue::Bool(true))])
}
