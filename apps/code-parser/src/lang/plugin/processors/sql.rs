//! SQL extractor, written against the `tree-sitter-sequel` grammar. A table is a class and its columns are its
//! fields; views, procedures, functions and triggers are functions reading and writing columns. The grammar does not
//! cover the headers of every dialect's procedures (`CREATE PROCEDURE ...` of MySQL or T-SQL), so those are read from
//! the text in front of their body.

use std::collections::{BTreeMap, HashMap, HashSet};

use tree_sitter::Node;

use crate::facts::{AccessKind, TypeRef};
use crate::graph::{AttrValue, NodeKind};
use crate::lang::common::{Cx, ScopeKind, children, pos_of};

mod routines;
mod script;
mod statements;
mod tables;

use self::script::*;

/// Columns known for each table of the file, by table name.
type Columns = HashMap<String, HashSet<String>>;

/// Reads the facts of a SQL script.
pub fn walk(root: Node<'_>, cx: &mut Cx<'_>) {
    SqlSyntax::walk_tree(root, cx);
}

struct SqlSyntax;

impl SqlSyntax {
    fn walk_tree(root: Node<'_>, cx: &mut Cx<'_>) {
        let mut columns = Columns::new();
        Self::collect_columns(root, cx, &mut columns);
        let nodes = children(root);
        let mut script = Script::default();
        let mut previous_end = 0;
        let mut index = 0;
        while index < nodes.len() {
            let node = nodes[index];
            index += 1;
            let lead = cx.slice(previous_end, node.start_byte());
            // comments are part of what is in front of the next statement
            if !node.is_extra() {
                previous_end = node.end_byte();
            }
            match node.kind() {
                "statement" => Self::statement(node, cx, &columns, &mut script, lead),
                // `REFERENCES t` without columns: the grammar reads it apart from the foreign key it ends
                "ERROR"
                    if children(node)
                        .first()
                        .is_some_and(|first| first.kind() == "keyword_references") =>
                {
                    Self::late_reference(node, cx, &mut script);
                }
                "ERROR" | "block" => {
                    // a procedure the grammar cannot name: its header is the text in front of its body
                    let body = if node.kind() == "block" {
                        Some(node)
                    } else {
                        Self::find(node, "block")
                    };
                    let sibling = (node.kind() == "ERROR" && body.is_none())
                        .then(|| {
                            nodes
                                .get(index)
                                .copied()
                                .filter(|next| next.kind() == "block")
                        })
                        .flatten();
                    if let Some(body) = body.or(sibling) {
                        if sibling.is_some() {
                            index += 1;
                        }
                        let start = if node.kind() == "block" {
                            body.start_byte()
                        } else {
                            node.start_byte()
                        };
                        Self::routine(node, body, start, cx, &columns);
                    }
                }
                _ => {}
            }
        }
        Self::infer_references(cx);
    }

    /// Columns named after a table (`customer_id`, `customerid`) that no foreign key explains refer to that table.
    fn infer_references(cx: &mut Cx<'_>) {
        let tables: HashMap<String, String> = cx
            .facts
            .defs
            .iter()
            .filter(|def| def.kind == NodeKind::Class && !def.path.contains('/'))
            .map(|def| (singular(&def.name), def.path.clone()))
            .collect();
        let explained: HashSet<String> = cx
            .facts
            .type_refs
            .iter()
            .map(|reference| reference.owner.clone())
            .collect();
        let inferred: Vec<TypeRef> = cx
            .facts
            .defs
            .iter()
            .filter(|def| def.kind == NodeKind::Field && !explained.contains(&def.path))
            .filter_map(|def| {
                let (table, column) = def.path.split_once('/')?;
                let column = column.to_lowercase();
                let stem = reference_stem(&column)?;
                let target = tables.get(&singular(stem))?;
                (target != table).then(|| TypeRef {
                    owner: def.path.clone(),
                    target: vec![target.clone()],
                })
            })
            .collect();
        cx.facts.add_type_refs(inferred);
    }

    fn find<'t>(node: Node<'t>, kind: &str) -> Option<Node<'t>> {
        children(node).into_iter().find_map(|child| {
            if child.kind() == kind {
                Some(child)
            } else {
                Self::find(child, kind)
            }
        })
    }

    fn name_of(reference: Node<'_>, cx: &Cx<'_>) -> Option<String> {
        reference
            .child_by_field_name("name")
            .map(|name| Self::unquote(cx.text(name)))
    }

    fn unquote(text: &str) -> String {
        text.trim_matches(|c| matches!(c, '"' | '`' | '[' | ']' | '\''))
            .to_owned()
    }

    fn text_attr(value: &str) -> AttrValue {
        AttrValue::Text(value.to_owned())
    }

    /// The attributes of a statement that gets its own node: its kind and an excerpt of its text.
    fn statement_attrs(kind: &str, statement: &str) -> BTreeMap<String, AttrValue> {
        let mut attrs = Self::attrs(&[("sql", kind)]);
        attrs.insert("code".to_owned(), Self::text_attr(&excerpt(statement)));
        attrs
    }

    fn attrs(pairs: &[(&str, &str)]) -> BTreeMap<String, AttrValue> {
        pairs
            .iter()
            .map(|(key, value)| ((*key).to_owned(), Self::text_attr(value)))
            .collect()
    }

    /// The columns each table of the file declares, so that a bare column name can be matched to its table.
    fn collect_columns(node: Node<'_>, cx: &Cx<'_>, columns: &mut Columns) {
        if node.kind() == "create_table" {
            if let Some(table) = children(node)
                .into_iter()
                .find(|child| child.kind() == "object_reference")
                .and_then(|reference| Self::name_of(reference, cx))
            {
                let entry = columns.entry(table).or_default();
                for definition in Self::descendants(node, "column_definition") {
                    if let Some(name) = definition.child_by_field_name("name") {
                        entry.insert(Self::unquote(cx.text(name)));
                    }
                }
            }
            return;
        }
        for child in children(node) {
            Self::collect_columns(child, cx, columns);
        }
    }

    fn descendants<'t>(node: Node<'t>, kind: &str) -> Vec<Node<'t>> {
        let mut found = Vec::new();
        for child in children(node) {
            if child.kind() == kind {
                found.push(child);
            }
            found.extend(Self::descendants(child, kind));
        }
        found
    }

    fn statement(
        node: Node<'_>,
        cx: &mut Cx<'_>,
        columns: &Columns,
        script: &mut Script,
        lead: &str,
    ) {
        script.unresolved.clear();
        let Some(inner) = children(node).into_iter().next() else {
            return;
        };
        match inner.kind() {
            "create_table" => Self::create_table(inner, cx),
            "alter_table" => Self::alter_table(inner, cx, script),
            "create_view" => Self::view(inner, cx, columns),
            "create_function" => Self::function(inner, cx, columns),
            "select" | "update" | "delete" | "keyword_with" => {
                Self::query(node, cx, columns, script, lead)
            }
            // the rows of a data script are many: the table is written once, unless the rows come from a query
            "insert" if Self::find(inner, "select").is_some() => {
                Self::query(node, cx, columns, script, lead)
            }
            "insert" => Self::load(inner, cx, columns, script),
            _ => {}
        }
    }

    /// Rows loaded into a table by the script itself: one `load` operation per table, however many rows.
    fn load(insert: Node<'_>, cx: &mut Cx<'_>, columns: &Columns, script: &mut Script) {
        let Some(table) = children(insert)
            .into_iter()
            .find(|child| child.kind() == "object_reference")
            .and_then(|reference| Self::name_of(reference, cx))
        else {
            return;
        };
        if !script.loaded.insert(table.clone()) {
            return;
        }
        let path = cx.define(
            NodeKind::Function,
            &format!("load {table}"),
            insert,
            insert,
            Self::statement_attrs("query", cx.text(insert)),
        );
        cx.enter(path, ScopeKind::Function);
        Self::analyse(insert, cx, columns);
        cx.leave();
    }

    /// The table of a foreign key that the grammar left outside of its `ALTER TABLE`.
    fn late_reference(node: Node<'_>, cx: &mut Cx<'_>, script: &mut Script) {
        let Some(target) = children(node)
            .into_iter()
            .find(|child| child.kind() == "object_reference")
            .and_then(|reference| Self::name_of(reference, cx))
        else {
            return;
        };
        for owner in script.unresolved.drain(..) {
            cx.facts.add_type_ref(TypeRef {
                owner,
                target: vec![target.clone()],
            });
        }
    }

    /// A statement of the script that creates nothing is a query of its own: a function reading and writing what it names.
    fn query(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns, script: &mut Script, lead: &str) {
        let name = script.name(heading(lead));
        let path = cx.define(
            NodeKind::Function,
            &name,
            node,
            node,
            Self::statement_attrs("query", cx.text(node)),
        );
        cx.enter(path, ScopeKind::Function);
        Self::analyse(node, cx, columns);
        cx.leave();
    }
}
