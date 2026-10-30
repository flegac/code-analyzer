//! TypeScript / JavaScript extractor, written against the `tree-sitter-typescript` grammars.

use std::collections::BTreeMap;

use tree_sitter::Node;

use super::common::{Cx, ScopeKind, children, constant, flavor, pos_of};
use crate::facts::{AccessKind, Import, ImportedName, Inherit, Pos, TypeRef};
use crate::graph::{EdgeKind, NodeKind};

pub fn extract(root: Node<'_>, cx: &mut Cx<'_>) {
    visit_children(root, cx);
}

fn visit_children(node: Node<'_>, cx: &mut Cx<'_>) {
    for child in children(node) {
        visit(child, cx);
    }
}

fn visit_field(node: Node<'_>, field: &str, cx: &mut Cx<'_>) {
    if let Some(child) = node.child_by_field_name(field) {
        visit(child, cx);
    }
}

fn is_function_like(node: Node<'_>) -> bool {
    matches!(
        node.kind(),
        "arrow_function" | "function_expression" | "function" | "generator_function"
    )
}

fn visit(node: Node<'_>, cx: &mut Cx<'_>) {
    match node.kind() {
        "import_statement" => import(node, cx),
        "export_statement" => export(node, cx),
        "class_declaration" | "abstract_class_declaration" | "class" => class(node, cx),
        "interface_declaration" => interface(node, cx),
        "enum_declaration" => type_like(node, cx, "enum"),
        "type_alias_declaration" => type_like(node, cx, "alias"),
        "function_declaration" | "generator_function_declaration" => function_declaration(node, cx),
        "lexical_declaration" | "variable_declaration" => variables(node, cx),
        "arrow_function" | "function_expression" | "function" | "generator_function" => {
            closure(node, cx)
        }
        "assignment_expression" => assignment(node, cx),
        "augmented_assignment_expression" => augmented(node, cx),
        "update_expression" => update(node, cx),
        "call_expression" => call(node, cx),
        "new_expression" => new_expression(node, cx),
        "member_expression" | "subscript_expression" => read_chain(node, cx),
        "identifier" | "shorthand_property_identifier" => {
            cx.access(
                vec![cx.text(node).to_owned()],
                AccessKind::Read,
                pos_of(node),
            );
        }
        "catch_clause" => {
            if let Some(parameter) = node.child_by_field_name("parameter") {
                bind_pattern(parameter, cx);
            }
            visit_field(node, "body", cx);
        }
        "for_in_statement" => {
            if let Some(left) = node.child_by_field_name("left") {
                bind_pattern(left, cx);
            }
            visit_field(node, "right", cx);
            visit_field(node, "body", cx);
        }
        "type_annotation" | "type_arguments" | "type_parameters" | "decorator" => {}
        _ => visit_children(node, cx),
    }
}

/// `a`, `this.a.b`, `a[i].b` as a name chain, with the position of its last identifier.
fn chain_of(node: Node<'_>, cx: &Cx<'_>) -> Option<(Vec<String>, Pos)> {
    match node.kind() {
        "identifier" | "this" => Some((vec![cx.text(node).to_owned()], pos_of(node))),
        "member_expression" => {
            let object = node.child_by_field_name("object")?;
            let property = node.child_by_field_name("property")?;
            let (mut chain, _) = chain_of(object, cx)?;
            chain.push(cx.text(property).trim_start_matches('#').to_owned());
            Some((chain, pos_of(property)))
        }
        "subscript_expression" => chain_of(node.child_by_field_name("object")?, cx),
        "parenthesized_expression"
        | "non_null_expression"
        | "as_expression"
        | "satisfies_expression"
        | "await_expression" => chain_of(node.named_child(0)?, cx),
        _ => None,
    }
}

/// Name chains found in a type (`Foo`, `ns.Foo`, `Foo<Bar>`, `Foo[]`).
fn type_chains(node: Node<'_>, cx: &Cx<'_>, out: &mut Vec<Vec<String>>) {
    match node.kind() {
        "type_identifier" | "identifier" => out.push(vec![cx.text(node).to_owned()]),
        "nested_type_identifier" | "member_expression" => {
            let chain: Vec<String> = cx.text(node).split('.').map(str::to_owned).collect();
            out.push(chain);
        }
        "generic_type" => {
            if let Some(name) = node.child_by_field_name("name") {
                type_chains(name, cx, out);
            }
        }
        _ => {
            for child in children(node) {
                type_chains(child, cx, out);
            }
        }
    }
}

fn push_type_refs(annotation: Node<'_>, cx: &mut Cx<'_>, owner: &str) {
    let mut chains = Vec::new();
    type_chains(annotation, cx, &mut chains);
    for target in chains {
        cx.facts.type_refs.push(TypeRef {
            owner: owner.to_owned(),
            target,
        });
    }
}

fn read_chain(node: Node<'_>, cx: &mut Cx<'_>) {
    match chain_of(node, cx) {
        Some((chain, pos)) => cx.access(chain, AccessKind::Read, pos),
        None => visit_field(node, "object", cx),
    }
    if node.kind() == "subscript_expression" {
        visit_field(node, "index", cx);
    }
}

fn import(node: Node<'_>, cx: &mut Cx<'_>) {
    let Some(source) = node.child_by_field_name("source") else {
        return;
    };
    let module = cx.text(source).trim_matches(['"', '\'', '`']).to_owned();

    let mut names = Vec::new();
    let mut namespace = None;
    for clause in children(node)
        .into_iter()
        .filter(|child| child.kind() == "import_clause")
    {
        for part in children(clause) {
            match part.kind() {
                "identifier" => {
                    names.push(ImportedName {
                        name: "default".to_owned(),
                        alias: Some(cx.text(part).to_owned()),
                    });
                }
                "named_imports" => names.extend(specifiers(part, cx)),
                "namespace_import" => {
                    namespace = children(part).first().map(|id| cx.text(*id).to_owned());
                }
                _ => {}
            }
        }
    }

    if !names.is_empty() || namespace.is_none() {
        cx.import(Import {
            module: module.clone(),
            names,
            alias: None,
        });
    }
    if namespace.is_some() {
        cx.import(Import {
            module,
            names: Vec::new(),
            alias: namespace,
        });
    }
}

/// `{ a, b as c }` of an import or an export clause.
fn specifiers(list: Node<'_>, cx: &Cx<'_>) -> Vec<ImportedName> {
    children(list)
        .into_iter()
        .filter(|spec| matches!(spec.kind(), "import_specifier" | "export_specifier"))
        .filter_map(|spec| {
            let name = spec.child_by_field_name("name")?;
            Some(ImportedName {
                name: cx.text(name).to_owned(),
                alias: spec
                    .child_by_field_name("alias")
                    .map(|alias| cx.text(alias).to_owned()),
            })
        })
        .collect()
}

fn export(node: Node<'_>, cx: &mut Cx<'_>) {
    if let Some(declaration) = node.child_by_field_name("declaration") {
        visit(declaration, cx);
        return;
    }
    if let Some(source) = node.child_by_field_name("source") {
        let module = cx.text(source).trim_matches(['"', '\'', '`']).to_owned();
        let names = children(node)
            .into_iter()
            .filter(|child| child.kind() == "export_clause")
            .flat_map(|clause| specifiers(clause, cx))
            .collect();
        cx.import(Import {
            module,
            names,
            alias: None,
        });
        return;
    }
    visit_children(node, cx);
}

fn class(node: Node<'_>, cx: &mut Cx<'_>) {
    let Some(name_node) = node.child_by_field_name("name") else {
        visit_field(node, "body", cx);
        return;
    };
    let path = cx.define(
        NodeKind::Type,
        cx.text(name_node),
        node,
        name_node,
        flavor("class"),
    );

    for heritage in children(node)
        .into_iter()
        .filter(|child| child.kind() == "class_heritage")
    {
        for clause in children(heritage) {
            let kind = match clause.kind() {
                "extends_clause" => EdgeKind::Extends,
                "implements_clause" => EdgeKind::Implements,
                _ => continue,
            };
            let mut chains = Vec::new();
            for base in children(clause)
                .into_iter()
                .filter(|base| base.kind() != "type_arguments")
            {
                match chain_of(base, cx) {
                    Some((chain, _)) => chains.push(chain),
                    None => type_chains(base, cx, &mut chains),
                }
            }
            for target in chains {
                cx.facts.inherits.push(Inherit {
                    owner: path.clone(),
                    target,
                    kind,
                });
            }
        }
    }

    cx.enter(path, ScopeKind::Type);
    if let Some(body) = node.child_by_field_name("body") {
        for member in children(body) {
            class_member(member, cx);
        }
    }
    cx.leave();
}

fn class_member(member: Node<'_>, cx: &mut Cx<'_>) {
    match member.kind() {
        "method_definition" => {
            let Some(name_node) = member.child_by_field_name("name") else {
                return;
            };
            let name = cx.text(name_node).trim_start_matches('#');
            if name == "constructor" {
                declare_parameter_properties(member, cx);
            }
            function_body(member, NodeKind::Method, name, name_node, cx);
        }
        "abstract_method_signature" | "method_signature" => {
            if let Some(name_node) = member.child_by_field_name("name") {
                let name = cx.text(name_node).trim_start_matches('#');
                cx.define(NodeKind::Method, name, member, name_node, BTreeMap::new());
            }
        }
        "public_field_definition" | "field_definition" => field_definition(member, cx),
        "class_static_block" => visit_children(member, cx),
        _ => {}
    }
}

fn field_definition(member: Node<'_>, cx: &mut Cx<'_>) {
    let Some(name_node) = member
        .child_by_field_name("name")
        .or_else(|| member.child_by_field_name("property"))
    else {
        return;
    };
    let name = cx.text(name_node).trim_start_matches('#');
    let value = member.child_by_field_name("value");

    if let Some(callable) = value.filter(|v| is_function_like(*v)) {
        let path = cx.define(NodeKind::Method, name, member, name_node, BTreeMap::new());
        enter_function(path, callable, cx);
        return;
    }

    let path = cx.define(NodeKind::Field, name, member, name_node, BTreeMap::new());
    if let Some(annotation) = member.child_by_field_name("type") {
        push_type_refs(annotation, cx, &path);
    }
    if let Some(value) = value {
        visit(value, cx);
    }
}

/// `constructor(private http: Http)` declares the field `http`.
fn declare_parameter_properties(constructor: Node<'_>, cx: &mut Cx<'_>) {
    let Some(parameters) = constructor.child_by_field_name("parameters") else {
        return;
    };
    let Some(owner_type) = cx.enclosing_type() else {
        return;
    };
    for parameter in children(parameters) {
        let promoted = (0..parameter.child_count())
            .filter_map(|index| parameter.child(index))
            .any(|part| {
                matches!(
                    part.kind(),
                    "accessibility_modifier" | "readonly" | "override_modifier"
                )
            });
        let Some(pattern) = parameter
            .child_by_field_name("pattern")
            .filter(|p| p.kind() == "identifier")
        else {
            continue;
        };
        if promoted {
            let path = cx.define_in(
                &owner_type,
                NodeKind::Field,
                cx.text(pattern),
                parameter,
                pattern,
                BTreeMap::new(),
            );
            if let Some(annotation) = parameter.child_by_field_name("type") {
                push_type_refs(annotation, cx, &path);
            }
        }
    }
}

fn interface(node: Node<'_>, cx: &mut Cx<'_>) {
    let Some(name_node) = node.child_by_field_name("name") else {
        return;
    };
    let path = cx.define(
        NodeKind::Type,
        cx.text(name_node),
        node,
        name_node,
        flavor("interface"),
    );

    for clause in children(node)
        .into_iter()
        .filter(|child| child.kind() == "extends_type_clause")
    {
        let mut chains = Vec::new();
        type_chains(clause, cx, &mut chains);
        for target in chains {
            cx.facts.inherits.push(Inherit {
                owner: path.clone(),
                target,
                kind: EdgeKind::Extends,
            });
        }
    }

    cx.enter(path.clone(), ScopeKind::Type);
    if let Some(body) = node.child_by_field_name("body") {
        for member in children(body) {
            let Some(name_node) = member.child_by_field_name("name") else {
                continue;
            };
            let name = cx.text(name_node);
            match member.kind() {
                "property_signature" => {
                    let field =
                        cx.define(NodeKind::Field, name, member, name_node, BTreeMap::new());
                    if let Some(annotation) = member.child_by_field_name("type") {
                        push_type_refs(annotation, cx, &field);
                    }
                }
                "method_signature" => {
                    cx.define(NodeKind::Method, name, member, name_node, BTreeMap::new());
                }
                _ => {}
            }
        }
    }
    cx.leave();
}

fn type_like(node: Node<'_>, cx: &mut Cx<'_>, kind: &str) {
    if let Some(name_node) = node.child_by_field_name("name") {
        cx.define(
            NodeKind::Type,
            cx.text(name_node),
            node,
            name_node,
            flavor(kind),
        );
    }
}

fn function_declaration(node: Node<'_>, cx: &mut Cx<'_>) {
    let Some(name_node) = node.child_by_field_name("name") else {
        return;
    };
    function_body(node, NodeKind::Function, cx.text(name_node), name_node, cx);
}

/// Defines a function or method and walks its parameters and body.
fn function_body(node: Node<'_>, kind: NodeKind, name: &str, name_node: Node<'_>, cx: &mut Cx<'_>) {
    let path = cx.define(kind, name, node, name_node, BTreeMap::new());
    enter_function(path, node, cx);
}

fn enter_function(path: String, callable: Node<'_>, cx: &mut Cx<'_>) {
    cx.enter(path, ScopeKind::Function);
    bind_parameters(callable, cx);
    visit_field(callable, "body", cx);
    cx.leave();
}

fn bind_parameters(callable: Node<'_>, cx: &mut Cx<'_>) {
    if let Some(parameter) = callable.child_by_field_name("parameter") {
        bind_pattern(parameter, cx);
    }
    let Some(parameters) = callable.child_by_field_name("parameters") else {
        return;
    };
    for parameter in children(parameters) {
        match parameter.child_by_field_name("pattern") {
            Some(pattern) => bind_pattern(pattern, cx),
            None => bind_pattern(parameter, cx),
        }
        if let Some(default) = parameter.child_by_field_name("value") {
            visit(default, cx);
        }
    }
}

/// Binds every name introduced by a destructuring pattern.
fn bind_pattern(pattern: Node<'_>, cx: &mut Cx<'_>) {
    match pattern.kind() {
        "identifier" | "shorthand_property_identifier_pattern" => cx.bind_local(cx.text(pattern)),
        "assignment_pattern" | "object_assignment_pattern" => {
            if let Some(left) = pattern.child_by_field_name("left") {
                bind_pattern(left, cx);
            }
        }
        "type_annotation" => {}
        _ => {
            for child in children(pattern) {
                bind_pattern(child, cx);
            }
        }
    }
}

fn variables(node: Node<'_>, cx: &mut Cx<'_>) {
    let is_const = cx.text(node).starts_with("const");
    for declarator in children(node)
        .into_iter()
        .filter(|child| child.kind() == "variable_declarator")
    {
        let name_node = declarator.child_by_field_name("name");
        let value = declarator.child_by_field_name("value");
        let at_module_level = cx.scope_kind() == ScopeKind::Module;

        match name_node.filter(|n| n.kind() == "identifier") {
            Some(name_node) if at_module_level => {
                let name = cx.text(name_node);
                match value.filter(|v| is_function_like(*v)) {
                    Some(callable) => {
                        let path = cx.define(
                            NodeKind::Function,
                            name,
                            declarator,
                            name_node,
                            BTreeMap::new(),
                        );
                        enter_function(path, callable, cx);
                    }
                    None => {
                        let attrs = if is_const {
                            constant()
                        } else {
                            BTreeMap::new()
                        };
                        let path =
                            cx.define(NodeKind::Variable, name, declarator, name_node, attrs);
                        if let Some(annotation) = declarator.child_by_field_name("type") {
                            push_type_refs(annotation, cx, &path);
                        }
                        if let Some(value) = value {
                            visit(value, cx);
                        }
                    }
                }
            }
            _ => {
                if let Some(name_node) = name_node {
                    bind_pattern(name_node, cx);
                }
                if let Some(value) = value {
                    visit(value, cx);
                }
            }
        }
    }
}

/// An anonymous function: its parameters shadow names of the enclosing function, its body counts for it.
fn closure(node: Node<'_>, cx: &mut Cx<'_>) {
    bind_parameters(node, cx);
    visit_field(node, "body", cx);
}

fn assignment(node: Node<'_>, cx: &mut Cx<'_>) {
    if let Some(left) = node.child_by_field_name("left") {
        write_target(left, cx, false);
    }
    visit_field(node, "right", cx);
}

fn augmented(node: Node<'_>, cx: &mut Cx<'_>) {
    if let Some(left) = node.child_by_field_name("left") {
        write_target(left, cx, true);
    }
    visit_field(node, "right", cx);
}

fn update(node: Node<'_>, cx: &mut Cx<'_>) {
    if let Some(argument) = node.child_by_field_name("argument") {
        write_target(argument, cx, true);
    }
}

fn write_target(target: Node<'_>, cx: &mut Cx<'_>, also_read: bool) {
    let Some((chain, pos)) = chain_of(target, cx) else {
        if !matches!(target.kind(), "object_pattern" | "array_pattern") {
            visit(target, cx);
        }
        return;
    };
    if target.kind() == "member_expression"
        && let Some(property) = target.child_by_field_name("property")
    {
        cx.declare_field_from_assignment(&chain, target, property);
    }
    cx.access(chain.clone(), AccessKind::Write, pos);
    if also_read {
        cx.access(chain, AccessKind::Read, pos);
    }
    if target.kind() == "subscript_expression" {
        visit_field(target, "index", cx);
    }
}

fn call(node: Node<'_>, cx: &mut Cx<'_>) {
    if let Some(function) = node.child_by_field_name("function") {
        match chain_of(function, cx) {
            Some((chain, pos)) => cx.access(chain, AccessKind::Call, pos),
            None => {
                if function.kind() == "member_expression" {
                    visit_field(function, "object", cx);
                } else {
                    visit(function, cx);
                }
            }
        }
    }
    visit_field(node, "arguments", cx);
}

fn new_expression(node: Node<'_>, cx: &mut Cx<'_>) {
    if let Some(constructor) = node.child_by_field_name("constructor") {
        match chain_of(constructor, cx) {
            Some((chain, pos)) => cx.access(chain, AccessKind::Call, pos),
            None => visit(constructor, cx),
        }
    }
    visit_field(node, "arguments", cx);
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use crate::facts::{AccessKind, FileFacts};
    use crate::graph::NodeKind;
    use crate::lang::{Lang, extract};

    fn facts(source: &str) -> FileFacts {
        extract(
            Lang::TypeScript,
            "src/app/counter.ts",
            source.as_bytes(),
            Path::new("."),
        )
        .expect("ts parses")
    }

    const SAMPLE: &str = r#"
import { helper, Config as Cfg } from './util';
import * as fs from 'node:fs';

export const LIMIT = 10;

export class Counter extends Base implements Runnable {
  private history: number[] = [];
  value = 0;

  constructor(private readonly store: Store) {
    super();
  }

  bump(): void {
    this.value += 1;
    this.history.push(this.value);
    helper(this.store.read());
  }
}

export function run(counter: Counter) {
  counter.bump();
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

        assert!(kinds.contains(&("LIMIT", NodeKind::Variable)));
        assert!(kinds.contains(&("Counter", NodeKind::Type)));
        assert!(kinds.contains(&("Counter/history", NodeKind::Field)));
        assert!(kinds.contains(&("Counter/value", NodeKind::Field)));
        assert!(kinds.contains(&("Counter/store", NodeKind::Field)));
        assert!(kinds.contains(&("Counter/bump", NodeKind::Method)));
        assert!(kinds.contains(&("run", NodeKind::Function)));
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

        assert!(has(&["this", "value"], AccessKind::Write));
        assert!(has(&["this", "history", "push"], AccessKind::Call));
        assert!(has(&["this", "store", "read"], AccessKind::Call));
        assert!(has(&["helper"], AccessKind::Call));
    }

    #[test]
    fn records_imports_and_heritage() {
        let facts = facts(SAMPLE);

        assert!(
            facts
                .imports
                .iter()
                .any(|i| i.module == "./util" && i.names.len() == 2)
        );
        assert!(
            facts
                .imports
                .iter()
                .any(|i| i.module == "node:fs" && i.alias.as_deref() == Some("fs"))
        );
        assert_eq!(facts.inherits.len(), 2);
    }
}
