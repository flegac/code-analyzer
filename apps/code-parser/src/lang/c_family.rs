//! Extractor for the C-like languages (C++, GLSL, Slang), written against the `tree-sitter-cpp`,
//! `tree-sitter-glsl` and `tree-sitter-slang` grammars, which share the node names of `tree-sitter-c`.

use std::collections::BTreeMap;

use std::path::Path;

use tree_sitter::{Language, Node};

use super::Lang;
use super::common::{Cx, ScopeKind, children, pos_of};
use crate::facts::{AccessKind, FileFacts, Import, ImportedName, Inherit, Pos, TypeRef};
use crate::graph::{EdgeKind, NodeKind};

use super::LanguageSyntax;

/// C++, GLSL and Slang, which share one reading of their syntax trees; `dialect` says which of them a file is.
#[derive(Debug, Clone, Copy)]
pub struct CFamilySyntax {
    dialect: Lang,
}

impl CFamilySyntax {
    pub const CPP: Self = Self { dialect: Lang::Cpp };
    pub const GLSL: Self = Self {
        dialect: Lang::Glsl,
    };
    pub const SLANG: Self = Self {
        dialect: Lang::Slang,
    };
}

impl LanguageSyntax for CFamilySyntax {
    fn grammar(&self, _rel: &str) -> Language {
        match self.dialect {
            Lang::Glsl => tree_sitter_glsl::LANGUAGE_GLSL.into(),
            Lang::Slang => tree_sitter_slang::LANGUAGE_SLANG.into(),
            _ => tree_sitter_cpp::LANGUAGE.into(),
        }
    }

    fn new_facts(&self, rel: &str, _root: &Path, lines: u32) -> FileFacts {
        FileFacts::new(rel.to_owned(), Self::module(rel), self.dialect, lines)
    }

    fn walk(&self, root: Node<'_>, cx: &mut Cx<'_>) {
        Self::walk_tree(root, cx);
    }

    fn has_implicit_this(&self) -> bool {
        self.dialect != Lang::Glsl
    }

    fn has_global_scope(&self) -> bool {
        true
    }

    fn self_names(&self) -> &'static [&'static str] {
        match self.dialect {
            Lang::Glsl => &[],
            _ => &["this"],
        }
    }

    fn mutators(&self) -> &'static [&'static str] {
        match self.dialect {
            Lang::Cpp => &[
                "push_back",
                "push_front",
                "pop_back",
                "pop_front",
                "emplace",
                "emplace_back",
                "emplace_front",
                "insert",
                "erase",
                "clear",
                "resize",
                "reserve",
                "assign",
                "append",
                "swap",
                "fill",
                "reset",
                "push",
                "pop",
            ],
            _ => &[],
        }
    }
}

impl CFamilySyntax {
    /// Module id of a C-like file: the path with dots, extension kept so `foo.h` and `foo.cpp` stay apart.
    fn module(rel: &str) -> String {
        rel.replace('/', ".")
    }

    fn walk_tree(root: Node<'_>, cx: &mut Cx<'_>) {
        Self::visit_declarations(root, cx);
    }

    /// Declarations of a file or a namespace. Slang's `ConstantBuffer<Light> buffer;` is read as a type followed by an
    /// expression, so the pair is taken for the variable it declares.
    fn visit_declarations(node: Node<'_>, cx: &mut Cx<'_>) {
        let nodes = children(node);
        let mut index = 0;
        while index < nodes.len() {
            let current = nodes[index];
            if current.kind() == "template_type"
                && let Some(next) = nodes.get(index + 1)
                && next.kind() == "expression_statement"
                && let Some(name) = next
                    .named_child(0)
                    .filter(|name| name.kind() == "identifier")
            {
                let path = cx.define(
                    NodeKind::Variable,
                    cx.text(name),
                    *next,
                    name,
                    BTreeMap::new(),
                );
                for argument in Self::template_arguments(current, cx) {
                    cx.facts.type_refs.push(TypeRef {
                        owner: path.clone(),
                        target: argument,
                    });
                }
                index += 2;
                continue;
            }
            Self::visit(current, cx);
            index += 1;
        }
    }

    /// The types between the angle brackets of `Buffer<Light>`.
    fn template_arguments(node: Node<'_>, cx: &Cx<'_>) -> Vec<Vec<String>> {
        node.child_by_field_name("arguments")
            .into_iter()
            .flat_map(children)
            .filter_map(|argument| {
                let declared = argument.child_by_field_name("type").unwrap_or(argument);
                Self::segments(declared, cx)
            })
            .collect()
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
            "preproc_include" => Self::include(node, cx),
            "import_statement" => Self::import_statement(node, cx),
            "preproc_def" => Self::macro_definition(node, cx),
            "namespace_definition" | "linkage_specification" => {
                if let Some(body) = node.child_by_field_name("body") {
                    Self::visit_declarations(body, cx);
                }
            }
            "extension_specifier" => Self::extension(node, cx),
            "template_declaration" => Self::template(node, cx),
            "class_specifier" | "struct_specifier" | "union_specifier" => {
                Self::type_specifier(node, cx, NodeKind::Class, None);
            }
            "interface_specifier" => Self::type_specifier(node, cx, NodeKind::Interface, None),
            "enum_specifier" => Self::type_specifier(node, cx, NodeKind::Enum, None),
            "type_definition" => Self::type_definition(node, cx),
            "function_definition" => Self::function(node, cx),
            "field_declaration" => Self::field_declaration(node, cx),
            "declaration" => Self::declaration(node, cx),
            "lambda_expression" => Self::lambda(node, cx),
            "call_expression" => Self::call(node, cx),
            "new_expression" => Self::new_expression(node, cx),
            "assignment_expression" => Self::assignment(node, cx),
            "update_expression" => Self::update(node, cx),
            "field_expression" | "qualified_identifier" | "subscript_expression" => {
                Self::read_chain(node, cx);
            }
            "identifier" | "this" => cx.access(
                vec![cx.text(node).to_owned()],
                AccessKind::Read,
                pos_of(node),
            ),
            "comment"
            | "module_declaration"
            | "preproc_function_def"
            | "preproc_call"
            | "attribute_declaration"
            | "attribute_specifier"
            | "hlsl_attribute"
            | "using_declaration"
            | "alias_declaration"
            | "static_assert_declaration"
            | "template_argument_list"
            | "string_literal"
            | "number_literal" => {}
            _ => Self::visit_children(node, cx),
        }
    }

    /// Segments of a name: `std::vector<int>` -> `["std", "vector"]`.
    fn segments(node: Node<'_>, cx: &Cx<'_>) -> Option<Vec<String>> {
        match node.kind() {
            "identifier"
            | "type_identifier"
            | "field_identifier"
            | "namespace_identifier"
            | "this"
            | "destructor_name"
            | "operator_name" => Some(vec![cx.text(node).to_owned()]),
            "qualified_identifier" | "scoped_namespace_identifier" | "scoped_type_identifier" => {
                let mut path = match node.child_by_field_name("scope") {
                    Some(scope) => Self::segments(scope, cx)?,
                    None => Vec::new(),
                };
                path.extend(Self::segments(node.child_by_field_name("name")?, cx)?);
                Some(path)
            }
            "template_type" | "template_function" | "template_method" => {
                Self::segments(node.child_by_field_name("name")?, cx)
            }
            "struct_specifier" | "class_specifier" | "union_specifier" | "enum_specifier" => {
                Self::segments(node.child_by_field_name("name")?, cx)
            }
            _ => None,
        }
    }

    /// `a`, `this->a.b`, `ns::f`, `v[i].f` as a name chain, with the position of its last identifier.
    fn chain_of(node: Node<'_>, cx: &Cx<'_>) -> Option<(Vec<String>, Pos)> {
        match node.kind() {
            "identifier" | "this" => Some((vec![cx.text(node).to_owned()], pos_of(node))),
            "qualified_identifier" | "template_function" | "template_method" => {
                let name = node.child_by_field_name("name").unwrap_or(node);
                Some((Self::segments(node, cx)?, pos_of(name)))
            }
            "field_expression" => {
                let argument = node.child_by_field_name("argument")?;
                let field = node.child_by_field_name("field")?;
                let (mut chain, _) = Self::chain_of(argument, cx)?;
                chain.extend(Self::segments(field, cx)?);
                Some((chain, pos_of(field)))
            }
            "subscript_expression"
            | "parenthesized_expression"
            | "pointer_expression"
            | "cast_expression" => Self::chain_of(
                node.child_by_field_name("argument")
                    .or_else(|| node.child_by_field_name("value"))
                    .or_else(|| node.named_child(0))?,
                cx,
            ),
            _ => None,
        }
    }

    fn read_chain(node: Node<'_>, cx: &mut Cx<'_>) {
        match Self::chain_of(node, cx) {
            Some((chain, pos)) => cx.access(chain, AccessKind::Read, pos),
            None => {
                if let Some(argument) = node.child_by_field_name("argument") {
                    Self::visit(argument, cx);
                }
                if node.kind() == "subscript_expression" {
                    Self::visit_field(node, "indices", cx);
                }
            }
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

    fn include(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(path) = node.child_by_field_name("path") else {
            return;
        };
        let text = cx.text(path);
        let module = text.trim_matches(|c| matches!(c, '<' | '>' | '"'));
        if !module.is_empty() {
            cx.import(Import {
                module: module.to_owned(),
                names: Vec::new(),
                alias: None,
            });
        }
    }

    /// Slang `import a.b;`.
    fn import_statement(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(name) = children(node).into_iter().next() else {
            return;
        };
        let module = cx.text(name).trim().replace(' ', "");
        if !module.is_empty() {
            cx.import(Import {
                module,
                names: vec![ImportedName {
                    name: "*".to_owned(),
                    alias: None,
                }],
                alias: None,
            });
        }
    }

    /// `#define NAME value` is a constant.
    fn macro_definition(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(name) = node.child_by_field_name("name") {
            cx.define(
                NodeKind::Constant,
                cx.text(name),
                node,
                name,
                BTreeMap::new(),
            );
        }
    }

    /// Slang `extension Light { .. }` adds members to a type declared elsewhere.
    fn extension(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(target) = children(node)
            .into_iter()
            .find_map(|child| Self::segments(child, cx))
            .and_then(|path| path.last().cloned())
        else {
            return;
        };
        cx.enter(target, ScopeKind::Type);
        if let Some(body) = children(node)
            .into_iter()
            .find(|child| child.kind() == "field_declaration_list")
        {
            Self::visit_children(body, cx);
        }
        cx.leave();
    }

    fn template(node: Node<'_>, cx: &mut Cx<'_>) {
        for child in children(node) {
            if child.kind() != "template_parameter_list" {
                Self::visit(child, cx);
            }
        }
    }

    /// Declares a `struct`/`class`/`enum`; `alias` names an anonymous one given a name by a `typedef`.
    fn type_specifier(
        node: Node<'_>,
        cx: &mut Cx<'_>,
        kind: NodeKind,
        alias: Option<(&str, Node<'_>)>,
    ) {
        let Some(body) = node.child_by_field_name("body") else {
            return;
        };
        let named = node.child_by_field_name("name");
        let Some((name, name_node)) = named
            .and_then(|name| {
                Self::segments(name, cx)
                    .and_then(|path| path.last().cloned())
                    .map(|n| (n, name))
            })
            .or_else(|| alias.map(|(name, name_node)| (name.to_owned(), name_node)))
        else {
            Self::visit_children(body, cx);
            return;
        };
        let path = cx.define(kind, &name, node, name_node, BTreeMap::new());

        for clause in children(node)
            .into_iter()
            .filter(|child| child.kind() == "base_class_clause")
        {
            for base in children(clause) {
                if let Some(target) = Self::segments(base, cx) {
                    cx.facts.inherits.push(Inherit {
                        owner: path.clone(),
                        target,
                        kind: EdgeKind::Extends,
                    });
                }
            }
        }

        cx.enter(path, ScopeKind::Type);
        for member in children(body) {
            if member.kind() == "enumerator" {
                if let Some(constant) = member.child_by_field_name("name") {
                    cx.define(
                        NodeKind::Constant,
                        cx.text(constant),
                        member,
                        constant,
                        BTreeMap::new(),
                    );
                }
            } else {
                Self::visit(member, cx);
            }
        }
        cx.leave();
    }

    /// `typedef struct { .. } Name;` names the anonymous struct.
    fn type_definition(node: Node<'_>, cx: &mut Cx<'_>) {
        let alias = node
            .child_by_field_name("declarator")
            .and_then(|declarator| Self::declared_name(declarator, cx));
        let Some(specifier) = node.child_by_field_name("type") else {
            return;
        };
        let kind = match specifier.kind() {
            "enum_specifier" => NodeKind::Enum,
            "struct_specifier" | "class_specifier" | "union_specifier" => NodeKind::Class,
            _ => return,
        };
        match alias {
            Some((name, name_node)) => {
                Self::type_specifier(specifier, cx, kind, Some((&name, name_node)))
            }
            None => Self::type_specifier(specifier, cx, kind, None),
        }
    }

    /// The identifier a declarator introduces, through pointers, references, arrays and parentheses.
    fn declared_name<'t>(declarator: Node<'t>, cx: &Cx<'_>) -> Option<(String, Node<'t>)> {
        match declarator.kind() {
            "identifier" | "field_identifier" | "type_identifier" => {
                Some((cx.text(declarator).to_owned(), declarator))
            }
            "init_declarator"
            | "pointer_declarator"
            | "reference_declarator"
            | "array_declarator"
            | "parenthesized_declarator"
            | "function_declarator"
            | "attributed_declarator" => {
                let inner = declarator
                    .child_by_field_name("declarator")
                    .or_else(|| declarator.named_child(0))?;
                Self::declared_name(inner, cx)
            }
            _ => None,
        }
    }

    /// The function declarator under pointer and reference wrappers.
    fn function_declarator<'t>(declarator: Node<'t>) -> Option<Node<'t>> {
        match declarator.kind() {
            "function_declarator" => Some(declarator),
            "pointer_declarator"
            | "reference_declarator"
            | "parenthesized_declarator"
            | "attributed_declarator" => Self::function_declarator(
                declarator
                    .child_by_field_name("declarator")
                    .or_else(|| declarator.named_child(0))?,
            ),
            _ => None,
        }
    }

    fn is_type_name(name: &str, cx: &Cx<'_>) -> bool {
        name.chars().next().is_some_and(char::is_uppercase)
            || cx
                .facts
                .defs
                .iter()
                .any(|def| def.kind.is_type() && def.name == name)
    }

    fn function(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(declarator) = node
            .child_by_field_name("declarator")
            .and_then(Self::function_declarator)
        else {
            Self::visit_field(node, "body", cx);
            return;
        };
        let Some(name_node) = declarator.child_by_field_name("declarator") else {
            return;
        };
        let Some(mut path) = Self::segments(name_node, cx) else {
            return;
        };
        let Some(name) = path.pop() else {
            return;
        };
        let owner_type = path
            .last()
            .filter(|segment| Self::is_type_name(segment, cx))
            .cloned();

        let defined = match owner_type {
            Some(owner) => cx.define_in(
                &owner,
                NodeKind::Method,
                &name,
                node,
                name_node,
                BTreeMap::new(),
            ),
            None => {
                let kind = if cx.in_type() {
                    NodeKind::Method
                } else {
                    NodeKind::Function
                };
                cx.define(kind, &name, node, name_node, BTreeMap::new())
            }
        };

        cx.enter(defined, ScopeKind::Function);
        if let Some(parameters) = declarator.child_by_field_name("parameters") {
            for parameter in children(parameters) {
                if let Some(declared) = parameter.child_by_field_name("declarator")
                    && let Some((local, _)) = Self::declared_name(declared, cx)
                {
                    cx.bind_local(&local);
                }
            }
        }
        for child in children(node) {
            match child.kind() {
                "field_initializer_list" => Self::initializers(child, cx),
                "compound_statement" | "try_statement" | "function_body" => Self::visit(child, cx),
                _ => {}
            }
        }
        cx.leave();
    }

    /// `Foo() : count(c) {}` writes `count`.
    fn initializers(list: Node<'_>, cx: &mut Cx<'_>) {
        for initializer in children(list) {
            if let Some(field) = children(initializer).into_iter().next() {
                cx.access(
                    vec!["this".to_owned(), cx.text(field).to_owned()],
                    AccessKind::Write,
                    pos_of(field),
                );
            }
            Self::visit_field(initializer, "arguments", cx);
        }
    }

    /// Members of a class: data members are fields; prototypes are left to their definition.
    fn field_declaration(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(declared) = node.child_by_field_name("type")
            && matches!(
                declared.kind(),
                "struct_specifier" | "class_specifier" | "union_specifier" | "enum_specifier"
            )
        {
            Self::visit(declared, cx);
        }
        for declarator in Self::node_declarators(node) {
            if Self::function_declarator(declarator).is_some() {
                continue;
            }
            let Some((name, name_node)) = Self::declared_name(declarator, cx) else {
                continue;
            };
            let constant = cx.in_type()
                && Self::has_qualifier(node, cx, &["const", "constexpr"])
                && Self::has_qualifier(node, cx, &["static"]);
            let kind = if constant {
                NodeKind::Constant
            } else {
                NodeKind::Field
            };
            let path = cx.define(kind, &name, node, name_node, BTreeMap::new());
            if let Some(declared) = node.child_by_field_name("type") {
                Self::type_refs(declared, cx, &path);
            }
            if let Some(value) = declarator.child_by_field_name("value") {
                Self::visit(value, cx);
            }
        }
    }

    fn node_declarators(node: Node<'_>) -> Vec<Node<'_>> {
        let mut cursor = node.walk();
        node.children_by_field_name("declarator", &mut cursor)
            .collect()
    }

    fn has_qualifier(node: Node<'_>, cx: &Cx<'_>, words: &[&str]) -> bool {
        children(node).iter().any(|child| {
            matches!(child.kind(), "type_qualifier" | "storage_class_specifier")
                && words.contains(&cx.text(*child))
        })
    }

    /// A declaration at file or namespace level defines variables and constants; inside a function it binds locals.
    fn declaration(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(declared) = node.child_by_field_name("type")
            && matches!(
                declared.kind(),
                "struct_specifier" | "class_specifier" | "union_specifier" | "enum_specifier"
            )
        {
            Self::visit(declared, cx);
        }
        if let Some(block) = children(node)
            .into_iter()
            .find(|child| child.kind() == "field_declaration_list")
        {
            Self::interface_block(node, block, cx);
            return;
        }
        let inside_function = !cx.owner().is_empty();
        let in_type = cx.in_type();
        for declarator in Self::node_declarators(node) {
            if Self::function_declarator(declarator).is_some() {
                continue;
            }
            let Some((name, name_node)) = Self::declared_name(declarator, cx) else {
                Self::visit(declarator, cx);
                continue;
            };
            if inside_function {
                cx.bind_local(&name);
            } else {
                let constant = Self::has_qualifier(node, cx, &["const", "constexpr"]);
                let kind = match (in_type, constant) {
                    (true, _) => NodeKind::Field,
                    (false, true) => NodeKind::Constant,
                    (false, false) => NodeKind::Variable,
                };
                let path = cx.define(kind, &name, node, name_node, BTreeMap::new());
                if let Some(declared) = node.child_by_field_name("type") {
                    Self::type_refs(declared, cx, &path);
                }
            }
            if let Some(value) = declarator.child_by_field_name("value") {
                Self::visit(value, cx);
            } else if declarator.kind() != "identifier" {
                Self::visit_arguments_of(declarator, cx);
            }
        }
    }

    /// GLSL `uniform Block { .. } name;` is a type with an instance; without an instance its members are globals.
    fn interface_block(node: Node<'_>, body: Node<'_>, cx: &mut Cx<'_>) {
        let names: Vec<Node<'_>> = children(node)
            .into_iter()
            .filter(|child| child.kind() == "identifier")
            .collect();
        match names.as_slice() {
            [block, instance, ..] => {
                let path = cx.define(
                    NodeKind::Class,
                    cx.text(*block),
                    node,
                    *block,
                    BTreeMap::new(),
                );
                cx.enter(path.clone(), ScopeKind::Type);
                Self::visit_children(body, cx);
                cx.leave();
                let variable = cx.define(
                    NodeKind::Variable,
                    cx.text(*instance),
                    node,
                    *instance,
                    BTreeMap::new(),
                );
                cx.facts.type_refs.push(TypeRef {
                    owner: variable,
                    target: vec![cx.text(*block).to_owned()],
                });
            }
            _ => {
                for member in children(body)
                    .into_iter()
                    .filter(|m| m.kind() == "field_declaration")
                {
                    for declarator in Self::node_declarators(member) {
                        if let Some((name, name_node)) = Self::declared_name(declarator, cx) {
                            cx.define(
                                NodeKind::Variable,
                                &name,
                                member,
                                name_node,
                                BTreeMap::new(),
                            );
                        }
                    }
                }
            }
        }
    }

    /// `Foo f(1, x);` and `int a[n];` read what is in their parentheses and brackets.
    fn visit_arguments_of(declarator: Node<'_>, cx: &mut Cx<'_>) {
        for child in children(declarator) {
            if matches!(child.kind(), "argument_list" | "initializer_list") {
                Self::visit(child, cx);
            }
        }
    }

    fn lambda(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(declarator) = node.child_by_field_name("declarator")
            && let Some(parameters) = declarator.child_by_field_name("parameters")
        {
            for parameter in children(parameters) {
                if let Some(declared) = parameter.child_by_field_name("declarator")
                    && let Some((local, _)) = Self::declared_name(declared, cx)
                {
                    cx.bind_local(&local);
                }
            }
        }
        Self::visit_field(node, "body", cx);
    }

    fn call(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(function) = node.child_by_field_name("function") {
            match Self::chain_of(function, cx) {
                Some((chain, pos)) => cx.access(chain, AccessKind::Call, pos),
                None => {
                    if function.kind() == "field_expression" {
                        Self::visit_field(function, "argument", cx);
                    } else {
                        Self::visit(function, cx);
                    }
                }
            }
        }
        Self::visit_field(node, "arguments", cx);
    }

    /// `new Type(..)` instantiates `Type`.
    fn new_expression(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(created) = node.child_by_field_name("type")
            && let Some(chain) = Self::segments(created, cx)
        {
            cx.access(chain, AccessKind::Call, pos_of(created));
        }
        Self::visit_field(node, "arguments", cx);
    }

    fn assignment(node: Node<'_>, cx: &mut Cx<'_>) {
        let compound = node
            .child_by_field_name("operator")
            .is_some_and(|operator| cx.text(operator) != "=");
        if let Some(left) = node.child_by_field_name("left") {
            match Self::chain_of(left, cx) {
                Some((chain, pos)) => {
                    if left.kind() == "field_expression"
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

    fn update(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(target) = node.child_by_field_name("argument") else {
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
