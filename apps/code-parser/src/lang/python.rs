//! Python extractor, written against the `tree-sitter-python` grammar.

use std::collections::BTreeMap;

use std::path::Path;

use tree_sitter::{Language, Node};

use super::Lang;
use super::common::{Cx, ScopeKind, children, pos_of};
use crate::facts::{AccessKind, FileFacts, Import, ImportedName, Inherit, Pos, TypeRef};
use crate::graph::{EdgeKind, NodeKind};

use super::LanguageSyntax;

/// Python.
#[derive(Debug, Clone, Copy)]
pub struct PythonSyntax;

impl LanguageSyntax for PythonSyntax {
    fn grammar(&self, _rel: &str) -> Language {
        tree_sitter_python::LANGUAGE.into()
    }

    fn new_facts(&self, rel: &str, _root: &Path, lines: u32) -> FileFacts {
        let (module, is_package) = Self::module(rel);
        let mut facts = FileFacts::new(rel.to_owned(), module, Lang::Python, lines);
        facts.is_package = is_package;
        facts
    }

    fn walk(&self, root: Node<'_>, cx: &mut Cx<'_>) {
        Self::walk_tree(root, cx);
    }
    fn self_names(&self) -> &'static [&'static str] {
        &["self", "cls"]
    }
    fn mutators(&self) -> &'static [&'static str] {
        &[
            "append",
            "extend",
            "insert",
            "remove",
            "pop",
            "clear",
            "update",
            "add",
            "discard",
            "setdefault",
            "sort",
            "reverse",
            "popitem",
            "appendleft",
            "popleft",
            "extendleft",
        ]
    }
}

impl PythonSyntax {
    /// Dotted module id of a Python file: `pkg/mod.py` -> `pkg.mod`, `pkg/__init__.py` -> `pkg`.
    pub(super) fn module(rel: &str) -> (String, bool) {
        let stem = rel.strip_suffix(".py").unwrap_or(rel);
        let mut parts: Vec<&str> = stem.split('/').collect();
        let is_package = parts.last() == Some(&"__init__");
        if is_package {
            parts.pop();
        }
        if parts.is_empty() {
            return ("__init__".to_owned(), true);
        }
        (parts.join("."), is_package)
    }

    fn walk_tree(root: Node<'_>, cx: &mut Cx<'_>) {
        Self::visit_children(root, cx);
    }

    fn visit_children(node: Node<'_>, cx: &mut Cx<'_>) {
        for child in children(node) {
            Self::visit(child, cx);
        }
    }

    fn visit(node: Node<'_>, cx: &mut Cx<'_>) {
        match node.kind() {
            "class_definition" => Self::class(node, cx),
            "function_definition" => Self::function(node, cx),
            "decorated_definition" => {
                if let Some(definition) = node.child_by_field_name("definition") {
                    Self::visit(definition, cx);
                }
            }
            "import_statement" => Self::import(node, cx),
            "import_from_statement" => Self::import_from(node, cx),
            "assignment" => Self::assignment(node, cx),
            "augmented_assignment" => Self::augmented_assignment(node, cx),
            "for_statement" => Self::for_statement(node, cx),
            "for_in_clause" => Self::for_in_clause(node, cx),
            "as_pattern" => Self::as_pattern(node, cx),
            "named_expression" => Self::named_expression(node, cx),
            "lambda" => Self::lambda(node, cx),
            "call" => Self::call(node, cx),
            "attribute" | "subscript" => Self::read_chain(node, cx),
            "identifier" => cx.access(
                vec![cx.text(node).to_owned()],
                AccessKind::Read,
                pos_of(node),
            ),
            "keyword_argument" => {
                if let Some(value) = node.child_by_field_name("value") {
                    Self::visit(value, cx);
                }
            }
            "global_statement" | "nonlocal_statement" | "parameters" | "type"
            | "string_content" => {}
            _ => Self::visit_children(node, cx),
        }
    }

    /// `a`, `a.b.c`, `a[i].b` as a name chain, with the position of its last identifier.
    fn chain_of(node: Node<'_>, cx: &Cx<'_>) -> Option<(Vec<String>, Pos)> {
        match node.kind() {
            "identifier" => Some((vec![cx.text(node).to_owned()], pos_of(node))),
            "attribute" => {
                let object = node.child_by_field_name("object")?;
                let attribute = node.child_by_field_name("attribute")?;
                let (mut chain, _) = Self::chain_of(object, cx)?;
                chain.push(cx.text(attribute).to_owned());
                Some((chain, pos_of(attribute)))
            }
            "subscript" => Self::chain_of(node.child_by_field_name("value")?, cx),
            "parenthesized_expression" => Self::chain_of(node.named_child(0)?, cx),
            _ => None,
        }
    }

    fn read_chain(node: Node<'_>, cx: &mut Cx<'_>) {
        match Self::chain_of(node, cx) {
            Some((chain, pos)) => cx.access(chain, AccessKind::Read, pos),
            None => {
                if let Some(object) = node
                    .child_by_field_name("object")
                    .or_else(|| node.child_by_field_name("value"))
                {
                    Self::visit(object, cx);
                }
            }
        }
        if node.kind() == "subscript" {
            for index in children(node).into_iter().skip(1) {
                Self::visit(index, cx);
            }
        }
    }

    fn class(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(name_node) = node.child_by_field_name("name") else {
            return;
        };
        let path = cx.define(
            NodeKind::Class,
            cx.text(name_node),
            node,
            name_node,
            BTreeMap::new(),
        );

        if let Some(superclasses) = node.child_by_field_name("superclasses") {
            for base in children(superclasses) {
                if let Some((target, _)) = Self::chain_of(base, cx) {
                    cx.facts.inherits.push(Inherit {
                        owner: path.clone(),
                        target,
                        kind: EdgeKind::Extends,
                    });
                }
            }
        }

        cx.enter(path, ScopeKind::Type);
        if let Some(body) = node.child_by_field_name("body") {
            Self::visit(body, cx);
        }
        cx.leave();
    }

    fn function(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(name_node) = node.child_by_field_name("name") else {
            return;
        };
        let kind = if cx.in_type() {
            NodeKind::Method
        } else {
            NodeKind::Function
        };
        let path = cx.define(kind, cx.text(name_node), node, name_node, BTreeMap::new());

        cx.enter(path, ScopeKind::Function);
        if let Some(parameters) = node.child_by_field_name("parameters") {
            Self::bind_parameters(parameters, cx);
        }
        if let Some(body) = node.child_by_field_name("body") {
            Self::visit(body, cx);
        }
        cx.leave();
    }

    fn bind_parameters(parameters: Node<'_>, cx: &mut Cx<'_>) {
        for parameter in children(parameters) {
            match parameter.kind() {
                "identifier" => cx.bind_local(cx.text(parameter)),
                "default_parameter" | "typed_default_parameter" => {
                    if let Some(name) = parameter.child_by_field_name("name") {
                        cx.bind_local(cx.text(name));
                    }
                    if let Some(value) = parameter.child_by_field_name("value") {
                        Self::visit(value, cx);
                    }
                }
                _ => Self::bind_identifiers(parameter, cx, false),
            }
        }
    }

    /// Binds the first identifier of a parameter (`x: int`, `*args`) or every identifier of a target.
    fn bind_identifiers(node: Node<'_>, cx: &mut Cx<'_>, all: bool) {
        if node.kind() == "identifier" {
            cx.bind_local(cx.text(node));
            return;
        }
        for child in children(node) {
            if matches!(child.kind(), "type" | "attribute" | "subscript") {
                continue;
            }
            Self::bind_identifiers(child, cx, all);
            if !all && child.kind() == "identifier" {
                return;
            }
        }
    }

    fn assignment(node: Node<'_>, cx: &mut Cx<'_>) {
        let annotation = node.child_by_field_name("type");
        if let Some(left) = node.child_by_field_name("left") {
            Self::bind_target(left, cx, annotation);
        }
        if let Some(right) = node.child_by_field_name("right") {
            Self::visit(right, cx);
        }
    }

    fn augmented_assignment(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(left) = node.child_by_field_name("left") {
            match Self::chain_of(left, cx) {
                Some((chain, pos)) => {
                    cx.access(chain.clone(), AccessKind::Write, pos);
                    cx.access(chain, AccessKind::Read, pos);
                }
                None => Self::visit(left, cx),
            }
        }
        if let Some(right) = node.child_by_field_name("right") {
            Self::visit(right, cx);
        }
    }

    fn bind_target(target: Node<'_>, cx: &mut Cx<'_>, annotation: Option<Node<'_>>) {
        match target.kind() {
            "identifier" => Self::bind_name(target, cx, annotation),
            "attribute" => {
                let Some((chain, pos)) = Self::chain_of(target, cx) else {
                    Self::visit(target, cx);
                    return;
                };
                if let Some(name_node) = target.child_by_field_name("attribute") {
                    cx.declare_field_from_assignment(&chain, target, name_node);
                    if let Some(annotation) = annotation {
                        let owner = format!(
                            "{}/{}",
                            cx.enclosing_type().unwrap_or_default(),
                            cx.text(name_node)
                        );
                        Self::type_refs(annotation, cx, &owner);
                    }
                }
                cx.access(chain, AccessKind::Write, pos);
            }
            "subscript" => {
                if let Some((chain, pos)) = Self::chain_of(target, cx) {
                    cx.access(chain, AccessKind::Write, pos);
                }
                for index in children(target).into_iter().skip(1) {
                    Self::visit(index, cx);
                }
            }
            "pattern_list" | "tuple_pattern" | "list_pattern" | "tuple" | "list"
            | "list_splat_pattern" => {
                for child in children(target) {
                    Self::bind_target(child, cx, None);
                }
            }
            _ => {}
        }
    }

    /// A plain name on the left of `=`: module variable, class field or function local.
    fn bind_name(name_node: Node<'_>, cx: &mut Cx<'_>, annotation: Option<Node<'_>>) {
        let name = cx.text(name_node);
        let kind = match cx.scope_kind() {
            ScopeKind::Function => {
                cx.bind_local(name);
                return;
            }
            ScopeKind::Type => NodeKind::Field,
            ScopeKind::Module if Self::is_constant_name(name) => NodeKind::Constant,
            ScopeKind::Module => NodeKind::Variable,
        };
        let path = cx.define(kind, name, name_node, name_node, BTreeMap::new());
        if let Some(annotation) = annotation {
            Self::type_refs(annotation, cx, &path);
        }
    }

    fn is_constant_name(name: &str) -> bool {
        name.chars().any(char::is_alphabetic) && !name.chars().any(char::is_lowercase)
    }

    /// Every name used in a type annotation becomes a reference of `owner`.
    fn type_refs(annotation: Node<'_>, cx: &mut Cx<'_>, owner: &str) {
        if let Some((target, _)) = Self::chain_of(annotation, cx) {
            cx.facts.type_refs.push(TypeRef {
                owner: owner.to_owned(),
                target,
            });
            return;
        }
        for child in children(annotation) {
            Self::type_refs(child, cx, owner);
        }
    }

    fn for_statement(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(left) = node.child_by_field_name("left") {
            Self::bind_identifiers(left, cx, true);
        }
        for field in ["right", "body", "alternative"] {
            if let Some(child) = node.child_by_field_name(field) {
                Self::visit(child, cx);
            }
        }
    }

    fn for_in_clause(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(left) = node.child_by_field_name("left") {
            Self::bind_identifiers(left, cx, true);
        }
        if let Some(right) = node.child_by_field_name("right") {
            Self::visit(right, cx);
        }
    }

    /// `with x as y` and `except E as e`: the alias is a local, the rest is read.
    fn as_pattern(node: Node<'_>, cx: &mut Cx<'_>) {
        for child in children(node) {
            if child.kind() == "as_pattern_target" {
                Self::bind_identifiers(child, cx, true);
            } else {
                Self::visit(child, cx);
            }
        }
    }

    fn named_expression(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(name) = node.child_by_field_name("name") {
            cx.bind_local(cx.text(name));
        }
        if let Some(value) = node.child_by_field_name("value") {
            Self::visit(value, cx);
        }
    }

    fn lambda(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(parameters) = node.child_by_field_name("parameters") {
            Self::bind_parameters(parameters, cx);
        }
        if let Some(body) = node.child_by_field_name("body") {
            Self::visit(body, cx);
        }
    }

    fn call(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(function) = node.child_by_field_name("function") {
            match Self::chain_of(function, cx) {
                Some((chain, pos)) => cx.access(chain, AccessKind::Call, pos),
                None => Self::read_head(function, cx),
            }
        }
        if let Some(arguments) = node.child_by_field_name("arguments") {
            Self::visit(arguments, cx);
        }
    }

    /// The callee is not a plain chain (`f()()`, `a().b()`): only its object can hold names.
    fn read_head(function: Node<'_>, cx: &mut Cx<'_>) {
        match function.kind() {
            "attribute" => {
                if let Some(object) = function.child_by_field_name("object") {
                    Self::visit(object, cx);
                }
            }
            _ => Self::visit(function, cx),
        }
    }

    fn import(node: Node<'_>, cx: &mut Cx<'_>) {
        for child in children(node) {
            match child.kind() {
                "dotted_name" => cx.import(Import {
                    module: cx.text(child).to_owned(),
                    names: Vec::new(),
                    alias: None,
                }),
                "aliased_import" => {
                    let name = child
                        .child_by_field_name("name")
                        .map(|n| cx.text(n).to_owned());
                    let alias = child
                        .child_by_field_name("alias")
                        .map(|n| cx.text(n).to_owned());
                    if let Some(module) = name {
                        cx.import(Import {
                            module,
                            names: Vec::new(),
                            alias,
                        });
                    }
                }
                _ => {}
            }
        }
    }

    fn import_from(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(module_node) = node.child_by_field_name("module_name") else {
            return;
        };
        let module = cx.text(module_node).to_owned();

        let mut names = Vec::new();
        for child in children(node) {
            if child.id() == module_node.id() {
                continue;
            }
            match child.kind() {
                "dotted_name" => names.push(ImportedName {
                    name: cx.text(child).to_owned(),
                    alias: None,
                }),
                "aliased_import" => {
                    if let Some(name) = child.child_by_field_name("name") {
                        names.push(ImportedName {
                            name: cx.text(name).to_owned(),
                            alias: child
                                .child_by_field_name("alias")
                                .map(|a| cx.text(a).to_owned()),
                        });
                    }
                }
                "wildcard_import" => names.push(ImportedName {
                    name: "*".to_owned(),
                    alias: None,
                }),
                _ => {}
            }
        }
        cx.import(Import {
            module,
            names,
            alias: None,
        });
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use crate::facts::{AccessKind, FileFacts};
    use crate::graph::NodeKind;
    use crate::lang::Lang;

    fn facts(source: &str) -> FileFacts {
        Lang::Python
            .extract("pkg/mod.py", source.as_bytes(), Path::new("."))
            .expect("python parses")
    }

    const SAMPLE: &str = r#"
from pkg.other import helper, Config as Cfg
import os.path

LIMIT = 10

class Counter(Base):
    step: int = 1

    def __init__(self, start):
        self.value = start
        self.history = []

    def bump(self):
        self.value += self.step
        self.history.append(self.value)
        helper(self.value)
"#;

    #[test]
    fn finds_types_members_and_variables() {
        let facts = facts(SAMPLE);
        let kinds: Vec<_> = facts
            .defs
            .iter()
            .map(|d| (d.path.as_str(), d.kind))
            .collect();

        assert!(kinds.contains(&("LIMIT", NodeKind::Constant)));
        assert!(kinds.contains(&("Counter", NodeKind::Class)));
        assert!(kinds.contains(&("Counter/step", NodeKind::Field)));
        assert!(kinds.contains(&("Counter/value", NodeKind::Field)));
        assert!(kinds.contains(&("Counter/history", NodeKind::Field)));
        assert!(kinds.contains(&("Counter/bump", NodeKind::Method)));
    }

    #[test]
    fn records_accesses_with_their_kind() {
        let facts = facts(SAMPLE);
        let has = |chain: &[&str], kind: AccessKind| {
            facts
                .accesses
                .iter()
                .any(|a| a.owner == "Counter/bump" && a.kind == kind && a.chain == chain)
        };

        assert!(has(&["self", "value"], AccessKind::Write));
        assert!(has(&["self", "step"], AccessKind::Read));
        assert!(has(&["self", "history", "append"], AccessKind::Call));
        assert!(has(&["helper"], AccessKind::Call));
    }

    #[test]
    fn records_imports_and_bases() {
        let facts = facts(SAMPLE);

        assert!(
            facts
                .imports
                .iter()
                .any(|i| i.module == "pkg.other" && i.names.len() == 2)
        );
        assert!(
            facts
                .imports
                .iter()
                .any(|i| i.module == "os.path" && i.names.is_empty())
        );
        assert_eq!(facts.inherits[0].target, ["Base"]);
    }
}
