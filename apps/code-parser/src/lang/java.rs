//! Java extractor, written against the `tree-sitter-java` grammar.

use std::collections::BTreeMap;

use std::path::Path;

use tree_sitter::{Language, Node};

use super::Lang;
use super::common::{Cx, ScopeKind, children, pos_of};
use crate::facts::{AccessKind, FileFacts, Import, ImportedName, Inherit, Pos, TypeRef};
use crate::graph::{EdgeKind, NodeKind};

use super::LanguageSyntax;

/// Java.
#[derive(Debug, Clone, Copy)]
pub struct JavaSyntax;

impl LanguageSyntax for JavaSyntax {
    fn grammar(&self, _rel: &str) -> Language {
        tree_sitter_java::LANGUAGE.into()
    }

    fn new_facts(&self, rel: &str, _root: &Path, lines: u32) -> FileFacts {
        FileFacts::new(rel.to_owned(), Self::module(rel), Lang::Java, lines)
    }

    fn walk(&self, root: Node<'_>, cx: &mut Cx<'_>) {
        Self::walk_tree(root, cx);
    }
    fn self_names(&self) -> &'static [&'static str] {
        &["this", "super"]
    }
    fn mutators(&self) -> &'static [&'static str] {
        &[
            "add",
            "addAll",
            "addFirst",
            "addLast",
            "put",
            "putAll",
            "putIfAbsent",
            "remove",
            "removeAll",
            "removeIf",
            "clear",
            "set",
            "push",
            "pop",
            "poll",
            "offer",
            "sort",
            "append",
            "insert",
            "setLength",
            "retainAll",
            "replaceAll",
        ]
    }
    fn has_implicit_this(&self) -> bool {
        true
    }

    fn has_global_scope(&self) -> bool {
        true
    }
}

impl JavaSyntax {
    /// Dotted module id of a Java file: `src/main/java/com/x/Foo.java` -> `src.main.java.com.x.Foo`.
    fn module(rel: &str) -> String {
        rel.strip_suffix(".java").unwrap_or(rel).replace('/', ".")
    }

    fn walk_tree(root: Node<'_>, cx: &mut Cx<'_>) {
        Self::visit_children(root, cx);
    }

    fn visit_children(node: Node<'_>, cx: &mut Cx<'_>) {
        for child in children(node) {
            Self::visit(child, cx);
        }
    }

    fn visit_field(node: Node<'_>, field: &str, cx: &mut Cx<'_>) {
        if let Some(child) = node.child_by_field_name(field) {
            Self::visit(child, cx);
        }
    }

    fn visit(node: Node<'_>, cx: &mut Cx<'_>) {
        match node.kind() {
            "import_declaration" => Self::import(node, cx),
            "class_declaration" | "record_declaration" => {
                Self::type_declaration(node, cx, NodeKind::Class)
            }
            "interface_declaration" | "annotation_type_declaration" => {
                Self::type_declaration(node, cx, NodeKind::Interface);
            }
            "enum_declaration" => Self::type_declaration(node, cx, NodeKind::Enum),
            "method_declaration"
            | "constructor_declaration"
            | "compact_constructor_declaration" => {
                Self::method(node, cx);
            }
            "field_declaration" | "constant_declaration" => Self::field(node, cx),
            "local_variable_declaration" => Self::local_variable(node, cx),
            "enhanced_for_statement" => Self::enhanced_for(node, cx),
            "catch_clause" => Self::catch_clause(node, cx),
            "lambda_expression" => Self::lambda(node, cx),
            "method_invocation" => Self::invocation(node, cx),
            "object_creation_expression" => Self::creation(node, cx),
            "assignment_expression" => Self::assignment(node, cx),
            "update_expression" => Self::update(node, cx),
            "field_access" => Self::read_chain(node, cx),
            "identifier" => cx.access(
                vec![cx.text(node).to_owned()],
                AccessKind::Read,
                pos_of(node),
            ),
            "package_declaration"
            | "modifiers"
            | "annotation"
            | "marker_annotation"
            | "line_comment"
            | "block_comment"
            | "type_arguments"
            | "type_parameters" => {}
            _ => Self::visit_children(node, cx),
        }
    }

    /// Segments of a type name: `Map.Entry<K, V>` -> `["Map", "Entry"]`.
    fn segments(node: Node<'_>, cx: &Cx<'_>) -> Option<Vec<String>> {
        match node.kind() {
            "type_identifier" | "identifier" => Some(vec![cx.text(node).to_owned()]),
            "scoped_type_identifier" | "scoped_identifier" => {
                let mut path = Vec::new();
                for child in children(node) {
                    if let Some(part) = Self::segments(child, cx) {
                        path.extend(part);
                    }
                }
                (!path.is_empty()).then_some(path)
            }
            "generic_type" | "array_type" | "annotated_type" => children(node)
                .into_iter()
                .find_map(|child| Self::segments(child, cx)),
            _ => None,
        }
    }

    /// `a`, `this.a.b`, `Type.CONST`, `new Foo().bar` as a name chain, with the position of its last identifier.
    fn chain_of(node: Node<'_>, cx: &Cx<'_>) -> Option<(Vec<String>, Pos)> {
        match node.kind() {
            "identifier" | "this" | "super" => Some((vec![cx.text(node).to_owned()], pos_of(node))),
            "field_access" => {
                let object = node.child_by_field_name("object")?;
                let field = node.child_by_field_name("field")?;
                let (mut chain, _) = Self::chain_of(object, cx)?;
                chain.push(cx.text(field).to_owned());
                Some((chain, pos_of(field)))
            }
            "scoped_identifier" | "scoped_type_identifier" => {
                let path = Self::segments(node, cx)?;
                Some((path, pos_of(node)))
            }
            "object_creation_expression" => {
                let created = node.child_by_field_name("type")?;
                Some((Self::segments(created, cx)?, pos_of(created)))
            }
            "array_access" => Self::chain_of(node.child_by_field_name("array")?, cx),
            "parenthesized_expression" => Self::chain_of(node.named_child(0)?, cx),
            "cast_expression" => Self::chain_of(node.child_by_field_name("value")?, cx),
            _ => None,
        }
    }

    fn read_chain(node: Node<'_>, cx: &mut Cx<'_>) {
        match Self::chain_of(node, cx) {
            Some((chain, pos)) => cx.access(chain, AccessKind::Read, pos),
            None => Self::visit_field(node, "object", cx),
        }
    }

    fn type_refs(annotation: Node<'_>, cx: &mut Cx<'_>, owner: &str) {
        if let Some(target) = Self::segments(annotation, cx) {
            cx.facts.type_refs.push(TypeRef {
                owner: owner.to_owned(),
                target,
            });
        }
    }

    /// `import a.b.C;`, `import a.b.*;`, `import static a.b.C.m;`: one import each.
    fn import(node: Node<'_>, cx: &mut Cx<'_>) {
        let statik = (0..node.child_count())
            .filter_map(|index| node.child(index))
            .any(|child| child.kind() == "static");
        let wildcard = children(node)
            .iter()
            .any(|child| child.kind() == "asterisk");
        let Some(path) = children(node)
            .into_iter()
            .find(|child| matches!(child.kind(), "scoped_identifier" | "identifier"))
            .and_then(|path| Self::segments(path, cx))
        else {
            return;
        };

        let (module, names) = if wildcard {
            (path, vec!["*".to_owned()])
        } else if statik && path.len() > 1 {
            let member = path[path.len() - 1].clone();
            (path[..path.len() - 1].to_vec(), vec![member])
        } else {
            let name = path[path.len() - 1].clone();
            (path, vec![name])
        };
        cx.import(Import {
            module: module.join("."),
            names: names
                .into_iter()
                .map(|name| ImportedName { name, alias: None })
                .collect(),
            alias: None,
        });
    }

    fn type_declaration(node: Node<'_>, cx: &mut Cx<'_>, kind: NodeKind) {
        let Some(name_node) = node.child_by_field_name("name") else {
            return;
        };
        let path = cx.define(kind, cx.text(name_node), node, name_node, BTreeMap::new());

        for clause in children(node) {
            let edge = match clause.kind() {
                "superclass" | "extends_interfaces" => EdgeKind::Extends,
                "super_interfaces" => EdgeKind::Implements,
                _ => continue,
            };
            let mut targets = Vec::new();
            Self::collect_types(clause, cx, &mut targets);
            for target in targets {
                cx.facts.inherits.push(Inherit {
                    owner: path.clone(),
                    target,
                    kind: edge,
                });
            }
        }

        cx.enter(path.clone(), ScopeKind::Type);
        if let Some(parameters) = node.child_by_field_name("parameters") {
            for parameter in children(parameters) {
                if let Some(field_name) = parameter.child_by_field_name("name") {
                    let field_path = cx.define(
                        NodeKind::Field,
                        cx.text(field_name),
                        parameter,
                        field_name,
                        BTreeMap::new(),
                    );
                    if let Some(declared) = parameter.child_by_field_name("type") {
                        Self::type_refs(declared, cx, &field_path);
                    }
                }
            }
        }
        if let Some(body) = node.child_by_field_name("body") {
            for member in children(body) {
                if member.kind() == "enum_constant"
                    && let Some(constant) = member.child_by_field_name("name")
                {
                    cx.define(
                        NodeKind::Constant,
                        cx.text(constant),
                        member,
                        constant,
                        BTreeMap::new(),
                    );
                } else {
                    Self::visit(member, cx);
                }
            }
        }
        cx.leave();
    }

    fn collect_types(node: Node<'_>, cx: &Cx<'_>, out: &mut Vec<Vec<String>>) {
        for child in children(node) {
            match Self::segments(child, cx) {
                Some(target) => out.push(target),
                None => Self::collect_types(child, cx, out),
            }
        }
    }

    fn method(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(name_node) = node.child_by_field_name("name") else {
            return;
        };
        let path = cx.define(
            NodeKind::Method,
            cx.text(name_node),
            node,
            name_node,
            BTreeMap::new(),
        );

        cx.enter(path, ScopeKind::Function);
        if let Some(parameters) = node.child_by_field_name("parameters") {
            for parameter in children(parameters) {
                Self::bind_parameter(parameter, cx);
            }
        }
        Self::visit_field(node, "body", cx);
        cx.leave();
    }

    fn bind_parameter(parameter: Node<'_>, cx: &mut Cx<'_>) {
        let name = parameter.child_by_field_name("name").or_else(|| {
            children(parameter)
                .into_iter()
                .find_map(|child| child.child_by_field_name("name"))
        });
        if let Some(name) = name {
            cx.bind_local(cx.text(name));
        }
    }

    fn field(node: Node<'_>, cx: &mut Cx<'_>) {
        let constant = node.kind() == "constant_declaration"
            || children(node).iter().any(|child| {
                child.kind() == "modifiers" && {
                    let text = cx.text(*child);
                    text.contains("static") && text.contains("final")
                }
            });
        let kind = if constant {
            NodeKind::Constant
        } else {
            NodeKind::Field
        };
        for declarator in children(node)
            .into_iter()
            .filter(|child| child.kind() == "variable_declarator")
        {
            let Some(name_node) = declarator.child_by_field_name("name") else {
                continue;
            };
            let path = cx.define(kind, cx.text(name_node), node, name_node, BTreeMap::new());
            if let Some(declared) = node.child_by_field_name("type") {
                Self::type_refs(declared, cx, &path);
            }
            Self::visit_field(declarator, "value", cx);
        }
    }

    fn local_variable(node: Node<'_>, cx: &mut Cx<'_>) {
        for declarator in children(node)
            .into_iter()
            .filter(|child| child.kind() == "variable_declarator")
        {
            if let Some(name) = declarator.child_by_field_name("name") {
                cx.bind_local(cx.text(name));
            }
            Self::visit_field(declarator, "value", cx);
        }
    }

    fn enhanced_for(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(name) = node.child_by_field_name("name") {
            cx.bind_local(cx.text(name));
        }
        Self::visit_field(node, "value", cx);
        Self::visit_field(node, "body", cx);
    }

    fn catch_clause(node: Node<'_>, cx: &mut Cx<'_>) {
        for parameter in children(node) {
            if parameter.kind() == "catch_formal_parameter"
                && let Some(name) = parameter.child_by_field_name("name")
            {
                cx.bind_local(cx.text(name));
            }
        }
        Self::visit_field(node, "body", cx);
    }

    fn lambda(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(parameters) = node.child_by_field_name("parameters") {
            if parameters.kind() == "identifier" {
                cx.bind_local(cx.text(parameters));
            } else {
                for parameter in children(parameters) {
                    if parameter.kind() == "identifier" {
                        cx.bind_local(cx.text(parameter));
                    } else {
                        Self::bind_parameter(parameter, cx);
                    }
                }
            }
        }
        Self::visit_field(node, "body", cx);
    }

    fn invocation(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(name) = node.child_by_field_name("name") else {
            return;
        };
        let method = cx.text(name).to_owned();
        match node.child_by_field_name("object") {
            None => cx.access(vec![method], AccessKind::Call, pos_of(name)),
            Some(object) => match Self::chain_of(object, cx) {
                Some((mut chain, _)) => {
                    chain.push(method);
                    cx.access(chain, AccessKind::Call, pos_of(name));
                    if object.kind() == "object_creation_expression" {
                        Self::creation(object, cx);
                    }
                }
                None => Self::visit(object, cx),
            },
        }
        Self::visit_field(node, "arguments", cx);
    }

    /// `new Type(..)` instantiates `Type`.
    fn creation(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(created) = node.child_by_field_name("type")
            && let Some(chain) = Self::segments(created, cx)
        {
            cx.access(chain, AccessKind::Call, pos_of(created));
        }
        Self::visit_field(node, "arguments", cx);
        Self::visit_field(node, "object", cx);
    }

    fn assignment(node: Node<'_>, cx: &mut Cx<'_>) {
        let compound = node
            .child_by_field_name("operator")
            .is_some_and(|operator| cx.text(operator) != "=");
        if let Some(left) = node.child_by_field_name("left") {
            match Self::chain_of(left, cx) {
                Some((chain, pos)) => {
                    if left.kind() == "field_access"
                        && let Some(field) = left.child_by_field_name("field")
                    {
                        cx.declare_field_from_assignment(&chain, left, field);
                    }
                    cx.access(chain.clone(), AccessKind::Write, pos);
                    if compound {
                        cx.access(chain, AccessKind::Read, pos);
                    }
                }
                None => Self::visit(left, cx),
            }
        }
        Self::visit_field(node, "right", cx);
    }

    /// `count++` reads and writes `count`.
    fn update(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(target) = node.named_child(0) else {
            return;
        };
        match Self::chain_of(target, cx) {
            Some((chain, pos)) => {
                cx.access(chain.clone(), AccessKind::Write, pos);
                cx.access(chain, AccessKind::Read, pos);
            }
            None => Self::visit(target, cx),
        }
    }
}
