//! The tables and columns a statement reads and writes.

use super::*;

impl SqlSyntax {
    /// One statement: which tables it uses, then the columns it reads and writes, and the functions it calls.
    pub(super) fn analyse(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns) {
        let mut tables = Tables::default();
        Self::collect_tables(node, cx, &mut tables, false);
        Self::emit(node, cx, columns, &mut tables);
        let owner_pos = pos_of(node);
        // a table named without the columns being used is read or written as a whole
        for table in tables.order.clone() {
            let written = tables.written.contains(&table);
            if written && !tables.written_columns.contains(&table) {
                cx.access(vec![table], AccessKind::Write, owner_pos);
            } else if !written && !tables.touched.contains(&table) {
                cx.access(vec![table], AccessKind::Read, owner_pos);
            }
        }
    }

    /// `deleting`: the node is the `FROM` of a `DELETE`, whose tables are the ones written.
    pub(super) fn collect_tables(node: Node<'_>, cx: &Cx<'_>, tables: &mut Tables, deleting: bool) {
        match node.kind() {
            "relation" => {
                if let Some(reference) = children(node)
                    .into_iter()
                    .find(|child| child.kind() == "object_reference")
                    && let Some(table) = Self::name_of(reference, cx)
                {
                    let alias = node
                        .child_by_field_name("alias")
                        .map(|alias| Self::unquote(cx.text(alias)));
                    tables.add(&table, alias.as_deref());
                    if node
                        .parent()
                        .is_some_and(|parent| parent.kind() == "update")
                    {
                        tables.written.insert(table);
                    }
                }
            }
            "from" | "insert" => {
                let target = deleting || node.kind() == "insert";
                for child in children(node) {
                    if child.kind() == "object_reference" {
                        if let Some(table) = Self::name_of(child, cx) {
                            tables.add(&table, None);
                            if target {
                                tables.written.insert(table);
                            }
                        }
                    } else {
                        Self::collect_tables(child, cx, tables, false);
                    }
                }
            }
            _ => {
                let deletes = children(node).iter().any(|child| child.kind() == "delete");
                for child in children(node) {
                    Self::collect_tables(child, cx, tables, deletes && child.kind() == "from");
                }
            }
        }
    }

    pub(super) fn is_bound(cx: &Cx<'_>, name: &str) -> bool {
        cx.facts.locals.get(&cx.owner()).is_some_and(|names| {
            names.contains(name) || names.contains(name.trim_start_matches('@'))
        })
    }

    /// The table a column belongs to: the one its qualifier names, else the only table of the statement that has it.
    pub(super) fn column_table(
        qualifier: Option<&str>,
        column: &str,
        tables: &Tables,
        columns: &Columns,
    ) -> Option<String> {
        if let Some(qualifier) = qualifier {
            return Some(
                tables
                    .by_name
                    .get(qualifier)
                    .cloned()
                    .unwrap_or_else(|| qualifier.to_owned()),
            );
        }
        let having: Vec<&String> = tables
            .order
            .iter()
            .filter(|table| {
                columns
                    .get(*table)
                    .is_some_and(|known| known.contains(column))
            })
            .collect();
        match having.as_slice() {
            [only] => Some((*only).clone()),
            [] if tables.order.len() == 1
                && tables
                    .order
                    .iter()
                    .all(|table| !columns.contains_key(table)) =>
            {
                tables.order.first().cloned()
            }
            _ => None,
        }
    }

    pub(super) fn touch(
        cx: &mut Cx<'_>,
        tables: &mut Tables,
        table: String,
        column: &str,
        kind: AccessKind,
        node: Node<'_>,
    ) {
        tables.touched.insert(table.clone());
        if kind == AccessKind::Write {
            tables.written_columns.insert(table.clone());
        }
        cx.access(vec![table, column.to_owned()], kind, pos_of(node));
    }

    /// The qualifier and the name of a column written `alias.column` or `column`.
    pub(super) fn field_parts(field: Node<'_>, cx: &Cx<'_>) -> Option<(Option<String>, String)> {
        let name = Self::unquote(cx.text(field.child_by_field_name("name")?));
        let qualifier = children(field)
            .into_iter()
            .find(|child| child.kind() == "object_reference")
            .and_then(|reference| Self::name_of(reference, cx));
        Some((qualifier, name))
    }

    pub(super) fn emit(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns, tables: &mut Tables) {
        match node.kind() {
            "relation" | "object_reference" | "keyword_select" => {}
            "field" => {
                if let Some((qualifier, name)) = Self::field_parts(node, cx)
                    && !(qualifier.is_none() && Self::is_bound(cx, &name))
                    && let Some(table) =
                        Self::column_table(qualifier.as_deref(), &name, tables, columns)
                {
                    Self::touch(cx, tables, table, &name, AccessKind::Read, node);
                }
            }
            "invocation" => {
                if let Some(name) = children(node)
                    .into_iter()
                    .find(|child| child.kind() == "object_reference")
                    .and_then(|reference| Self::name_of(reference, cx))
                {
                    cx.access(vec![name], AccessKind::Call, pos_of(node));
                }
                for child in children(node)
                    .into_iter()
                    .filter(|child| child.kind() != "object_reference")
                {
                    Self::emit(child, cx, columns, tables);
                }
            }
            "insert" => {
                let table = children(node)
                    .into_iter()
                    .find(|child| child.kind() == "object_reference")
                    .and_then(|reference| Self::name_of(reference, cx));
                let mut listed = false;
                for child in children(node) {
                    match child.kind() {
                        "list"
                            if !listed
                                && table.is_some()
                                && children(child).iter().all(|item| item.kind() == "column") =>
                        {
                            listed = true;
                            for item in children(child) {
                                if let Some(name) = item
                                    .child_by_field_name("name")
                                    .or_else(|| item.named_child(0))
                                    .map(|name| Self::unquote(cx.text(name)))
                                {
                                    Self::touch(
                                        cx,
                                        tables,
                                        table.clone().unwrap_or_default(),
                                        &name,
                                        AccessKind::Write,
                                        item,
                                    );
                                }
                            }
                        }
                        "object_reference" => {}
                        _ => Self::emit(child, cx, columns, tables),
                    }
                }
            }
            "assignment" => {
                if let Some(left) = node.child_by_field_name("left")
                    && let Some((qualifier, name)) = Self::field_parts(left, cx)
                {
                    let target = qualifier
                        .as_deref()
                        .map(|q| {
                            tables
                                .by_name
                                .get(q)
                                .cloned()
                                .unwrap_or_else(|| q.to_owned())
                        })
                        .or_else(|| tables.written.iter().next().cloned());
                    if let Some(table) = target {
                        Self::touch(cx, tables, table, &name, AccessKind::Write, left);
                    }
                }
                if let Some(right) = node.child_by_field_name("right") {
                    Self::emit(right, cx, columns, tables);
                }
            }
            _ => {
                for child in children(node) {
                    Self::emit(child, cx, columns, tables);
                }
            }
        }
    }
}
