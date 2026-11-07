//! Tables, columns and their constraints.

use super::*;

impl SqlSyntax {
    pub(super) fn create_table(node: Node<'_>, cx: &mut Cx<'_>) {
        let Some(reference) = children(node)
            .into_iter()
            .find(|child| child.kind() == "object_reference")
        else {
            return;
        };
        let Some(name) = Self::name_of(reference, cx) else {
            return;
        };
        let schema = reference
            .child_by_field_name("schema")
            .map(|schema| Self::unquote(cx.text(schema)));
        let mut table_attrs = Self::attrs(&[("sql", "table")]);
        if let Some(schema) = schema {
            table_attrs.insert("schema".to_owned(), AttrValue::Text(schema));
        }
        let table = cx.define(NodeKind::Class, &name, node, reference, table_attrs);
        for definition in Self::descendants(node, "column_definition") {
            Self::column(definition, &table, cx);
        }
        for constraint in Self::descendants(node, "constraint") {
            Self::table_constraint(constraint, &table, cx);
        }
    }

    pub(super) fn column(definition: Node<'_>, table: &str, cx: &mut Cx<'_>) {
        let Some(name_node) = definition.child_by_field_name("name") else {
            return;
        };
        let name = Self::unquote(cx.text(name_node));
        let data_type = definition
            .child_by_field_name("type")
            .map_or_else(String::new, |node| {
                cx.text(node)
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .to_lowercase()
            });
        let mut column_attrs = Self::attrs(&[("sql", "column")]);
        if !data_type.is_empty() {
            column_attrs.insert("dataType".to_owned(), AttrValue::Text(data_type));
        }
        let words = Self::keywords(definition);
        if words.contains("primary") {
            column_attrs.insert("key".to_owned(), Self::text_attr("primary"));
        } else if words.contains("references") {
            column_attrs.insert("key".to_owned(), Self::text_attr("foreign"));
        } else if words.contains("unique") {
            column_attrs.insert("key".to_owned(), Self::text_attr("unique"));
        }
        let path = cx.define_in(
            table,
            NodeKind::Field,
            &name,
            definition,
            name_node,
            column_attrs,
        );
        if let Some(target) = Self::references(definition, cx) {
            cx.facts.add_type_ref(TypeRef {
                owner: path,
                target: vec![target],
            });
        }
    }

    /// The lowercase keywords written directly inside a node (`primary`, `references`, `not`...).
    pub(super) fn keywords(node: Node<'_>) -> HashSet<String> {
        children(node)
            .into_iter()
            .filter_map(|child| child.kind().strip_prefix("keyword_").map(str::to_owned))
            .collect()
    }

    /// The table after `REFERENCES` in a column definition or a constraint.
    pub(super) fn references(node: Node<'_>, cx: &Cx<'_>) -> Option<String> {
        let nodes = children(node);
        let after = nodes
            .iter()
            .position(|child| child.kind() == "keyword_references")?;
        nodes[after + 1..]
            .iter()
            .find(|child| child.kind() == "object_reference")
            .and_then(|reference| Self::name_of(*reference, cx))
    }

    /// `PRIMARY KEY (a, b)` and `FOREIGN KEY (a) REFERENCES t (b)`: the columns take the key and, for a foreign key, the table.
    pub(super) fn table_constraint(
        constraint: Node<'_>,
        table: &str,
        cx: &mut Cx<'_>,
    ) -> Vec<String> {
        let columns: Vec<String> = Self::descendants(constraint, "column")
            .into_iter()
            .filter_map(|column| {
                column
                    .child_by_field_name("name")
                    .or_else(|| column.named_child(0))
                    .map(|name| Self::unquote(cx.text(name)))
            })
            .collect();
        let target = Self::references(constraint, cx);
        let words = Self::keywords(constraint);
        let source = cx.text(constraint).to_lowercase();
        // `FOREIGN` is read as a plain name when no constraint is named: the whole clause tells
        let clause = constraint
            .parent()
            .map_or_else(|| source.clone(), |parent| cx.text(parent).to_lowercase());
        let foreign =
            target.is_some() || words.contains("foreign") || clause.contains("foreign key");
        let key = if foreign {
            "foreign"
        } else if source.contains("primary") || words.contains("primary") {
            "primary"
        } else if source.contains("unique") {
            "unique"
        } else {
            return Vec::new();
        };
        let mut waiting = Vec::new();
        for column in columns {
            let path = format!("{table}/{column}");
            if let Some(def) = cx.facts.def_mut(&path) {
                def.attrs
                    .entry("key".to_owned())
                    .or_insert_with(|| Self::text_attr(key));
            }
            if let Some(target) = &target {
                cx.facts.add_type_ref(TypeRef {
                    owner: path,
                    target: vec![target.clone()],
                });
            } else if foreign {
                waiting.push(path);
            }
        }
        waiting
    }

    /// `ALTER TABLE t ADD COLUMN c ...` and `ALTER TABLE t ADD FOREIGN KEY (c) REFERENCES u`.
    pub(super) fn alter_table(node: Node<'_>, cx: &mut Cx<'_>, script: &mut Script) {
        let Some(table) = children(node)
            .into_iter()
            .find(|child| child.kind() == "object_reference")
            .and_then(|reference| Self::name_of(reference, cx))
        else {
            return;
        };
        for definition in Self::descendants(node, "column_definition") {
            Self::column(definition, &table, cx);
        }
        for constraint in Self::descendants(node, "constraint") {
            script
                .unresolved
                .extend(Self::table_constraint(constraint, &table, cx));
        }
    }

    // ---- routines --------------------------------------------------------------------------------------------
}
