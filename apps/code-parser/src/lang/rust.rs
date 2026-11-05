//! Rust extractor, written against the `tree-sitter-rust` grammar.

use std::collections::BTreeMap;

use std::path::Path;

use tree_sitter::{Language, Node};

use super::Lang;
use super::common::{Cx, ScopeKind, children, pos_of};
use crate::facts::{AccessKind, FileFacts, Import, ImportedName, Inherit, Pos, TypeRef};
use crate::graph::{EdgeKind, NodeKind};

use super::LanguageSyntax;

/// Rust.
#[derive(Debug, Clone, Copy)]
pub struct RustSyntax;

impl LanguageSyntax for RustSyntax {
    fn grammar(&self, _rel: &str) -> Language {
        tree_sitter_rust::LANGUAGE.into()
    }

    fn new_facts(&self, rel: &str, root: &Path, lines: u32) -> FileFacts {
        let (module, prefix) = Self::module(rel, root);
        let mut facts = FileFacts::new(rel.to_owned(), module, Lang::Rust, lines);
        facts.crate_prefix = prefix;
        facts
    }

    fn walk(&self, root: Node<'_>, cx: &mut Cx<'_>) {
        Self::walk_tree(root, cx);
    }
    fn self_names(&self) -> &'static [&'static str] {
        &["self", "Self"]
    }
    fn mutators(&self) -> &'static [&'static str] {
        &[
            "push",
            "push_str",
            "push_back",
            "push_front",
            "pop",
            "pop_back",
            "pop_front",
            "insert",
            "remove",
            "clear",
            "extend",
            "retain",
            "truncate",
            "drain",
            "sort",
            "sort_by",
            "sort_by_key",
            "dedup",
            "entry",
            "get_mut",
            "iter_mut",
            "swap",
            "append",
            "resize",
            "set",
            "take",
            "replace",
        ]
    }
}

impl RustSyntax {
    /// Module id and crate prefix of a Rust file. The crate is the nearest folder holding a
    /// `Cargo.toml`; `src/` is dropped, `mod.rs` stands for its folder and `lib.rs` for the crate.
    pub(super) fn module(rel: &str, root: &Path) -> (String, Vec<String>) {
        let segments: Vec<&str> = rel.split('/').collect();
        let crate_depth = (0..segments.len())
            .rev()
            .find(|&depth| {
                root.join(segments[..depth].join("/"))
                    .join("Cargo.toml")
                    .is_file()
            })
            .unwrap_or(0);
        let prefix: Vec<String> = segments[..crate_depth]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();

        let mut inner = &segments[crate_depth..];
        if inner.first() == Some(&"src") {
            inner = &inner[1..];
        }
        let (file, dirs) = match inner.split_last() {
            Some((file, dirs)) => (file.strip_suffix(".rs").unwrap_or(file), dirs),
            None => ("", &[][..]),
        };

        let mut path: Vec<String> = dirs.iter().map(|s| (*s).to_owned()).collect();
        let has_library = root
            .join(segments[..segments.len() - 1].join("/"))
            .join("lib.rs")
            .is_file();
        match file {
            "mod" => {}
            "lib" if dirs.is_empty() => {}
            "main" if dirs.is_empty() && !has_library => {}
            other => path.push(other.to_owned()),
        }

        let mut id: Vec<String> = prefix.clone();
        id.extend(path);
        if id.is_empty() {
            id.push("crate".to_owned());
        }
        (id.join("."), prefix)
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
            "mod_item" => Self::visit_field(node, "body", cx),
            "struct_item" | "union_item" => Self::struct_item(node, cx),
            "enum_item" => Self::type_item(node, cx, NodeKind::Enum),
            "type_item" => Self::type_item(node, cx, NodeKind::Class),
            "trait_item" => Self::trait_item(node, cx),
            "impl_item" => Self::impl_item(node, cx),
            "function_item" | "function_signature_item" => Self::function(node, cx),
            "const_item" | "static_item" => Self::constant_item(node, cx),
            "use_declaration" => Self::use_declaration(node, cx),
            "closure_expression" => Self::closure(node, cx),
            "call_expression" => Self::call(node, cx),
            "struct_expression" => Self::struct_expression(node, cx),
            "field_expression" | "scoped_identifier" => Self::read_chain(node, cx),
            "assignment_expression" => Self::assignment(node, cx, false),
            "compound_assignment_expr" => Self::assignment(node, cx, true),
            "reference_expression" => Self::reference(node, cx),
            "identifier" => cx.access(
                vec![cx.text(node).to_owned()],
                AccessKind::Read,
                pos_of(node),
            ),
            "attribute_item"
            | "inner_attribute_item"
            | "macro_invocation"
            | "macro_definition"
            | "token_tree" => {}
            _ => Self::visit_generic(node, cx),
        }
    }

    /// Nodes carrying a `pattern` field (`let`, `match` arms, `for`, `if let`) bind its names.
    fn visit_generic(node: Node<'_>, cx: &mut Cx<'_>) {
        let pattern = node.child_by_field_name("pattern");
        if let Some(pattern) = pattern {
            Self::bind_pattern(pattern, cx);
        }
        for child in children(node) {
            if pattern.is_some_and(|p| p.id() == child.id()) {
                continue;
            }
            Self::visit(child, cx);
        }
    }

    fn bind_pattern(pattern: Node<'_>, cx: &mut Cx<'_>) {
        if pattern.kind() == "identifier" {
            cx.bind_local(cx.text(pattern));
            return;
        }
        for child in children(pattern) {
            Self::bind_pattern(child, cx);
        }
    }

    /// Segments of a path-like node: `a::b::C` -> `["a", "b", "C"]`.
    fn segments(node: Node<'_>, cx: &Cx<'_>) -> Option<Vec<String>> {
        match node.kind() {
            "identifier" | "type_identifier" | "field_identifier" | "crate" | "self" | "super"
            | "Self" => Some(vec![cx.text(node).to_owned()]),
            "scoped_identifier" | "scoped_type_identifier" => {
                let mut path = match node.child_by_field_name("path") {
                    Some(prefix) => Self::segments(prefix, cx)?,
                    None => Vec::new(),
                };
                path.push(cx.text(node.child_by_field_name("name")?).to_owned());
                Some(path)
            }
            "generic_type" => Self::segments(node.child_by_field_name("type")?, cx),
            "reference_type" | "pointer_type" => {
                Self::segments(node.child_by_field_name("type")?, cx)
            }
            "array_type" | "slice_type" => Self::segments(node.child_by_field_name("element")?, cx),
            _ => None,
        }
    }

    /// `a`, `self.a.b`, `Type::CONST`, `v[i].f` as a name chain, with the position of its last identifier.
    fn chain_of(node: Node<'_>, cx: &Cx<'_>) -> Option<(Vec<String>, Pos)> {
        match node.kind() {
            "identifier" | "self" => Some((vec![cx.text(node).to_owned()], pos_of(node))),
            "scoped_identifier" => {
                let name = node.child_by_field_name("name")?;
                Some((Self::segments(node, cx)?, pos_of(name)))
            }
            "field_expression" => {
                let value = node.child_by_field_name("value")?;
                let field = node.child_by_field_name("field")?;
                let (mut chain, _) = Self::chain_of(value, cx)?;
                chain.push(cx.text(field).to_owned());
                Some((chain, pos_of(field)))
            }
            "generic_function" => Self::chain_of(node.child_by_field_name("function")?, cx),
            "index_expression"
            | "parenthesized_expression"
            | "unary_expression"
            | "try_expression" => Self::chain_of(node.named_child(0)?, cx),
            _ => None,
        }
    }

    fn read_chain(node: Node<'_>, cx: &mut Cx<'_>) {
        match Self::chain_of(node, cx) {
            Some((chain, pos)) => cx.access(chain, AccessKind::Read, pos),
            None => Self::visit_field(node, "value", cx),
        }
    }

    fn type_refs(annotation: Node<'_>, cx: &mut Cx<'_>, owner: &str) {
        if let Some(target) = Self::segments(annotation, cx) {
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

    fn struct_item(node: Node<'_>, cx: &mut Cx<'_>) {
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

        cx.enter(path, ScopeKind::Type);
        if let Some(body) = node.child_by_field_name("body") {
            for field in children(body)
                .into_iter()
                .filter(|child| child.kind() == "field_declaration")
            {
                let Some(field_name) = field.child_by_field_name("name") else {
                    continue;
                };
                let field_path = cx.define(
                    NodeKind::Field,
                    cx.text(field_name),
                    field,
                    field_name,
                    BTreeMap::new(),
                );
                if let Some(field_type) = field.child_by_field_name("type") {
                    Self::type_refs(field_type, cx, &field_path);
                }
            }
        }
        cx.leave();
    }

    fn type_item(node: Node<'_>, cx: &mut Cx<'_>, kind: NodeKind) {
        if let Some(name_node) = node.child_by_field_name("name") {
            cx.define(kind, cx.text(name_node), node, name_node, BTreeMap::new());
        }
    }

    fn trait_item(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(name_node) = node.child_by_field_name("name") else {
            return;
        };
        let path = cx.define(
            NodeKind::Interface,
            cx.text(name_node),
            node,
            name_node,
            BTreeMap::new(),
        );

        if let Some(bounds) = node.child_by_field_name("bounds") {
            for bound in children(bounds) {
                if let Some(target) = Self::segments(bound, cx) {
                    cx.facts.inherits.push(Inherit {
                        owner: path.clone(),
                        target,
                        kind: EdgeKind::Extends,
                    });
                }
            }
        }

        cx.enter(path, ScopeKind::Type);
        Self::visit_field(node, "body", cx);
        cx.leave();
    }

    /// `impl Type { .. }` and `impl Trait for Type { .. }`: members belong to `Type`.
    fn impl_item(node: Node<'_>, cx: &mut Cx<'_>) {
        let target = node
            .child_by_field_name("type")
            .and_then(|ty| Self::segments(ty, cx));
        let Some(type_name) = target.as_ref().and_then(|path| path.last()).cloned() else {
            Self::visit_field(node, "body", cx);
            return;
        };

        if let Some(trait_path) = node
            .child_by_field_name("trait")
            .and_then(|t| Self::segments(t, cx))
        {
            cx.facts.inherits.push(Inherit {
                owner: type_name.clone(),
                target: trait_path,
                kind: EdgeKind::Implements,
            });
        }

        cx.enter(type_name, ScopeKind::Type);
        Self::visit_field(node, "body", cx);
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
            for parameter in children(parameters)
                .into_iter()
                .filter(|child| child.kind() == "parameter")
            {
                if let Some(pattern) = parameter.child_by_field_name("pattern") {
                    Self::bind_pattern(pattern, cx);
                }
            }
        }
        Self::visit_field(node, "body", cx);
        cx.leave();
    }

    fn constant_item(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(name_node) = node.child_by_field_name("name") else {
            return;
        };
        let kind = if cx.in_type() || node.kind() == "const_item" {
            NodeKind::Constant
        } else {
            NodeKind::Variable
        };
        let path = cx.define(kind, cx.text(name_node), node, name_node, BTreeMap::new());
        if let Some(annotation) = node.child_by_field_name("type") {
            Self::type_refs(annotation, cx, &path);
        }
        Self::visit_field(node, "value", cx);
    }

    fn closure(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(parameters) = node.child_by_field_name("parameters") {
            Self::bind_pattern(parameters, cx);
        }
        Self::visit_field(node, "body", cx);
    }

    fn call(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(function) = node.child_by_field_name("function") {
            match Self::chain_of(function, cx) {
                Some((chain, pos)) => cx.access(chain, AccessKind::Call, pos),
                None => {
                    if function.kind() == "field_expression" {
                        Self::visit_field(function, "value", cx);
                    } else {
                        Self::visit(function, cx);
                    }
                }
            }
        }
        Self::visit_field(node, "arguments", cx);
    }

    /// `Type { .. }` instantiates `Type`.
    fn struct_expression(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(name) = node.child_by_field_name("name")
            && let Some(chain) = Self::segments(name, cx)
        {
            cx.access(chain, AccessKind::Call, pos_of(name));
        }
        Self::visit_field(node, "body", cx);
    }

    fn assignment(node: Node<'_>, cx: &mut Cx<'_>, also_read: bool) {
        if let Some(left) = node.child_by_field_name("left") {
            match Self::chain_of(left, cx) {
                Some((chain, pos)) => {
                    if left.kind() == "field_expression"
                        && let Some(field) = left.child_by_field_name("field")
                    {
                        cx.declare_field_from_assignment(&chain, left, field);
                    }
                    cx.access(chain.clone(), AccessKind::Write, pos);
                    if also_read {
                        cx.access(chain, AccessKind::Read, pos);
                    }
                }
                None => Self::visit(left, cx),
            }
        }
        Self::visit_field(node, "right", cx);
    }

    /// `&mut place` lends the place for modification.
    fn reference(node: Node<'_>, cx: &mut Cx<'_>) {
        let mutable = children(node)
            .iter()
            .any(|child| child.kind() == "mutable_specifier");
        let value = node.child_by_field_name("value");
        match value.and_then(|v| Self::chain_of(v, cx).map(|chain| (v, chain))) {
            Some((_, (chain, pos))) => {
                let kind = if mutable {
                    AccessKind::Write
                } else {
                    AccessKind::Read
                };
                cx.access(chain, kind, pos);
            }
            None => Self::visit_field(node, "value", cx),
        }
    }

    fn use_declaration(node: Node<'_>, cx: &mut Cx<'_>) {
        if let Some(argument) = node.child_by_field_name("argument") {
            let mut imports = Vec::new();
            Self::flatten_use(argument, &mut Vec::new(), cx, &mut imports);
            for import in imports {
                cx.import(import);
            }
        }
    }

    /// Expands a `use` tree into one import per leaf; module paths are joined with `::`.
    fn flatten_use(node: Node<'_>, prefix: &mut Vec<String>, cx: &Cx<'_>, out: &mut Vec<Import>) {
        match node.kind() {
            "use_as_clause" => {
                let alias = node
                    .child_by_field_name("alias")
                    .map(|a| cx.text(a).to_owned());
                if let Some(path) = node
                    .child_by_field_name("path")
                    .and_then(|p| Self::segments(p, cx))
                {
                    out.push(Self::leaf(prefix, &path, alias));
                }
            }
            "use_wildcard" => {
                if let Some(path) = children(node).first().and_then(|p| Self::segments(*p, cx)) {
                    let module = prefix
                        .iter()
                        .chain(path.iter())
                        .cloned()
                        .collect::<Vec<_>>()
                        .join("::");
                    out.push(Import {
                        module,
                        names: vec![ImportedName {
                            name: "*".to_owned(),
                            alias: None,
                        }],
                        alias: None,
                    });
                }
            }
            "scoped_use_list" => {
                let base = node
                    .child_by_field_name("path")
                    .and_then(|p| Self::segments(p, cx))
                    .unwrap_or_default();
                let depth = prefix.len();
                prefix.extend(base);
                if let Some(list) = node.child_by_field_name("list") {
                    Self::flatten_use(list, prefix, cx, out);
                }
                prefix.truncate(depth);
            }
            "use_list" => {
                for child in children(node) {
                    Self::flatten_use(child, prefix, cx, out);
                }
            }
            _ => {
                if let Some(path) = Self::segments(node, cx) {
                    out.push(Self::leaf(prefix, &path, None));
                }
            }
        }
    }

    /// One imported item (`prefix::path`), or a whole module when the path ends with `self`.
    fn leaf(prefix: &[String], path: &[String], alias: Option<String>) -> Import {
        let mut full: Vec<String> = prefix.iter().chain(path.iter()).cloned().collect();
        let whole_module = full.last().is_some_and(|last| last == "self") && full.len() > 1;
        if whole_module {
            full.pop();
            return Import {
                module: full.join("::"),
                names: Vec::new(),
                alias,
            };
        }
        match full.pop() {
            Some(name) if !full.is_empty() => Import {
                module: full.join("::"),
                names: vec![ImportedName { name, alias }],
                alias: None,
            },
            Some(name) => Import {
                module: name,
                names: Vec::new(),
                alias,
            },
            None => Import {
                module: String::new(),
                names: Vec::new(),
                alias,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use crate::facts::{AccessKind, FileFacts};
    use crate::graph::{EdgeKind, NodeKind};
    use crate::lang::Lang;

    fn facts(source: &str) -> FileFacts {
        Lang::Rust
            .extract(
                "src/counter.rs",
                source.as_bytes(),
                Path::new("/definitely/not/there"),
            )
            .expect("rust parses")
    }

    const SAMPLE: &str = r#"
use crate::util::{helper, Config as Cfg};
use std::collections::HashMap;

pub const LIMIT: u32 = 10;

pub struct Counter {
    value: u32,
    history: Vec<u32>,
}

impl Counter {
    pub fn bump(&mut self) {
        self.value += 1;
        self.history.push(self.value);
        helper(self.value);
    }
}

impl Runnable for Counter {
    fn run(&self) {}
}

pub fn make() -> Counter {
    Counter { value: 0, history: Vec::new() }
}
"#;

    #[test]
    fn finds_types_members_and_functions() {
        let facts = facts(SAMPLE);
        let kinds: Vec<_> = facts
            .defs
            .iter()
            .map(|d| (d.path.as_str(), d.kind))
            .collect();

        assert!(kinds.contains(&("LIMIT", NodeKind::Constant)));
        assert!(kinds.contains(&("Counter", NodeKind::Class)));
        assert!(kinds.contains(&("Counter/value", NodeKind::Field)));
        assert!(kinds.contains(&("Counter/bump", NodeKind::Method)));
        assert!(kinds.contains(&("Counter/run", NodeKind::Method)));
        assert!(kinds.contains(&("make", NodeKind::Function)));
    }

    #[test]
    fn records_accesses_with_their_kind() {
        let facts = facts(SAMPLE);
        let has = |owner: &str, chain: &[&str], kind: AccessKind| {
            facts
                .accesses
                .iter()
                .any(|a| a.owner == owner && a.kind == kind && a.chain == chain)
        };

        assert!(has("Counter/bump", &["self", "value"], AccessKind::Write));
        assert!(has(
            "Counter/bump",
            &["self", "history", "push"],
            AccessKind::Call
        ));
        assert!(has("Counter/bump", &["helper"], AccessKind::Call));
        assert!(has("make", &["Counter"], AccessKind::Call));
    }

    #[test]
    fn records_imports_and_trait_impls() {
        let facts = facts(SAMPLE);

        assert!(facts.imports.iter().any(|i| i.module == "crate::util"
            && i.names.len() == 1
            && i.names[0].name == "helper"));
        assert!(
            facts
                .imports
                .iter()
                .any(|i| i.module == "crate::util" && i.names[0].alias.as_deref() == Some("Cfg"))
        );
        assert!(
            facts
                .imports
                .iter()
                .any(|i| i.module == "std::collections" && i.names[0].name == "HashMap")
        );
        assert!(facts.inherits.iter().any(|i| i.owner == "Counter"
            && i.target == ["Runnable"]
            && i.kind == EdgeKind::Implements));
    }
}
