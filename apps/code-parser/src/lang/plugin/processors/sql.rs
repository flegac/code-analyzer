//! SQL extractor, written against the `tree-sitter-sequel` grammar. A table is a class and its columns are its
//! fields; views, procedures, functions and triggers are functions reading and writing columns. The grammar does not
//! cover the headers of every dialect's procedures (`CREATE PROCEDURE ...` of MySQL or T-SQL), so those are read from
//! the text in front of their body.

use std::collections::{BTreeMap, HashMap, HashSet};

use tree_sitter::Node;

use crate::facts::{AccessKind, TypeRef};
use crate::graph::{AttrValue, NodeKind};
use crate::lang::common::{Cx, ScopeKind, children, pos_of};

/// Columns known for each table of the file, by table name.
type Columns = HashMap<String, HashSet<String>>;

/// The tables a statement names, by the name they go by (an alias, or the table itself).
#[derive(Default)]
struct Tables {
    by_name: HashMap<String, String>,
    /// In order of appearance, without repeats.
    order: Vec<String>,
    /// The tables the statement writes.
    written: HashSet<String>,
    /// Tables a column was recorded for.
    touched: HashSet<String>,
    /// Tables a column was written in.
    written_columns: HashSet<String>,
}

impl Tables {
    fn add(&mut self, table: &str, alias: Option<&str>) {
        if !self.order.iter().any(|known| known == table) {
            self.order.push(table.to_owned());
        }
        self.by_name.insert(table.to_owned(), table.to_owned());
        if let Some(alias) = alias {
            self.by_name.insert(alias.to_owned(), table.to_owned());
        }
    }
}

/// What is followed along a script: the names given to its queries, the tables it loads rows into, and the columns
/// that wait for the table of a foreign key the grammar read in two parts.
#[derive(Default)]
struct Script {
    count: usize,
    used: HashSet<String>,
    loaded: HashSet<String>,
    unresolved: Vec<String>,
}

impl Script {
    fn name(&mut self, title: Option<String>) -> String {
        self.count += 1;
        let base = title.unwrap_or_else(|| format!("query {}", self.count));
        let name = if self.used.contains(&base) {
            format!("{base} ({})", self.count)
        } else {
            base
        };
        self.used.insert(name.clone());
        name
    }
}

/// The first line of the note right above a statement (a comment, or a question written as plain text), as a name; `lead`
/// is the text in front of the statement, back to the previous one. A blank line ends the note.
fn heading(lead: &str) -> Option<String> {
    let lines: Vec<&str> = lead.lines().collect();
    let end = lines.iter().rposition(|line| !line.trim().is_empty())? + 1;
    let start = lines[..end]
        .iter()
        .rposition(|line| line.trim().is_empty())
        .map_or(0, |blank| blank + 1);
    let title = lines[start..end]
        .iter()
        .map(|line| {
            line.trim_start_matches(|c: char| {
                matches!(c, '-' | '/' | '*' | '#') || c.is_whitespace()
            })
            .trim_end_matches(|c: char| {
                matches!(c, '*' | '/' | ':' | '.' | ';') || c.is_whitespace()
            })
        })
        .find(|line| line.chars().any(char::is_alphanumeric))?
        .replace(['/', '\\'], "-");
    Some(title.chars().take(60).collect())
}

const EXCERPT_LINES: usize = 24;
const EXCERPT_WIDTH: usize = 100;

/// The first lines of a statement, without the indentation it shares, each cut to a readable width.
fn excerpt(statement: &str) -> String {
    let lines: Vec<&str> = statement.lines().filter(|line| !line.trim().is_empty()).collect();
    let indent = lines
        .iter()
        .skip(1)
        .map(|line| line.len() - line.trim_start().len())
        .min()
        .unwrap_or(0);
    let mut shown: Vec<String> = lines
        .iter()
        .enumerate()
        .take(EXCERPT_LINES)
        .map(|(index, line)| {
            let line = if index == 0 { line.trim_start() } else { &line[indent.min(line.len() - line.trim_start().len())..] };
            let line = line.trim_end();
            match line.char_indices().nth(EXCERPT_WIDTH) {
                Some((cut, _)) => format!("{}…", &line[..cut]),
                None => line.to_owned(),
            }
        })
        .collect();
    if lines.len() > EXCERPT_LINES {
        shown.push("…".to_owned());
    }
    shown.join("\n")
}

/// The table name a column name stands for: `customer_id` and `customerid` give `customer`.
fn reference_stem(column: &str) -> Option<&str> {
    let stem = column
        .strip_suffix("_id")
        .or_else(|| column.strip_suffix("id"))?;
    let stem = stem.trim_end_matches('_');
    (stem.len() > 1).then_some(stem)
}

/// A name without its plural, to match `categories` with `category_id`.
fn singular(name: &str) -> String {
    let name = name.to_lowercase();
    match name.strip_suffix("ies") {
        Some(stem) => format!("{stem}y"),
        None => name.strip_suffix('s').unwrap_or(&name).to_owned(),
    }
}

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

    // ---- tables ----------------------------------------------------------------------------------------------

    fn create_table(node: Node<'_>, cx: &mut Cx<'_>) {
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

    fn column(definition: Node<'_>, table: &str, cx: &mut Cx<'_>) {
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
    fn keywords(node: Node<'_>) -> HashSet<String> {
        children(node)
            .into_iter()
            .filter_map(|child| child.kind().strip_prefix("keyword_").map(str::to_owned))
            .collect()
    }

    /// The table after `REFERENCES` in a column definition or a constraint.
    fn references(node: Node<'_>, cx: &Cx<'_>) -> Option<String> {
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
    fn table_constraint(constraint: Node<'_>, table: &str, cx: &mut Cx<'_>) -> Vec<String> {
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
    fn alter_table(node: Node<'_>, cx: &mut Cx<'_>, script: &mut Script) {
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

    fn view(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns) {
        let Some(reference) = children(node)
            .into_iter()
            .find(|child| child.kind() == "object_reference")
        else {
            return;
        };
        let Some(name) = Self::name_of(reference, cx) else {
            return;
        };
        let path = cx.define(
            NodeKind::Function,
            &name,
            node,
            reference,
            Self::statement_attrs("view", cx.text(node)),
        );
        cx.enter(path, ScopeKind::Function);
        if let Some(query) = Self::find(node, "create_query").or_else(|| Self::find(node, "select"))
        {
            Self::analyse(query, cx, columns);
        }
        cx.leave();
    }

    fn function(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns) {
        let Some(reference) = children(node)
            .into_iter()
            .find(|child| child.kind() == "object_reference")
        else {
            return;
        };
        let Some(name) = Self::name_of(reference, cx) else {
            return;
        };
        let path = cx.define(
            NodeKind::Function,
            &name,
            node,
            reference,
            Self::statement_attrs("function", cx.text(node)),
        );
        cx.enter(path, ScopeKind::Function);
        for argument in Self::descendants(node, "function_argument") {
            if let Some(parameter) = children(argument)
                .into_iter()
                .find(|child| child.kind() == "identifier")
            {
                Self::bind(cx, cx.text(parameter));
            }
        }
        for declaration in Self::descendants(node, "function_declaration") {
            if let Some(variable) = children(declaration)
                .into_iter()
                .find(|child| child.kind() == "identifier")
            {
                Self::bind(cx, cx.text(variable));
            }
        }
        if let Some(body) = Self::find(node, "function_body") {
            Self::statements(body, cx, columns);
            Self::text_calls(body, cx);
        }
        cx.leave();
    }

    /// A parameter or variable: bound with and without the `@` of T-SQL.
    fn bind(cx: &mut Cx<'_>, name: &str) {
        cx.bind_local(name);
        cx.bind_local(name.trim_start_matches('@'));
    }

    /// The outermost statements of a body, each read on its own.
    fn statements(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns) {
        for child in children(node) {
            if child.kind() == "statement" {
                Self::analyse(child, cx, columns);
            } else {
                Self::statements(child, cx, columns);
            }
        }
    }

    /// A procedure, function or trigger of MySQL or T-SQL, named from the text in front of its body.
    fn routine(extent: Node<'_>, body: Node<'_>, start: usize, cx: &mut Cx<'_>, columns: &Columns) {
        let source = cx.slice(start, body.start_byte());
        let Some((kind, name, parameters)) = Self::header_of(source) else {
            return;
        };
        let path = cx.define(
            NodeKind::Function,
            &name,
            extent,
            extent,
            Self::statement_attrs(kind, cx.text(extent)),
        );
        cx.enter(path, ScopeKind::Function);
        for parameter in parameters {
            Self::bind(cx, &parameter);
        }
        Self::statements(body, cx, columns);
        Self::text_calls(body, cx);
        cx.leave();
    }

    /// `CREATE [OR REPLACE] [DEFINER=...] PROCEDURE name (IN a INT, b INT)` or `... name @a INT, @b INT AS`: the kind of
    /// routine, its name without schema or quotes, and the names of its parameters.
    fn header_of(header: &str) -> Option<(&'static str, String, Vec<String>)> {
        let tokens: Vec<&str> = header.split_whitespace().collect();
        let at = tokens.iter().position(|token| {
            matches!(
                token.to_uppercase().as_str(),
                "PROCEDURE" | "PROC" | "FUNCTION" | "TRIGGER"
            )
        })?;
        let kind = match tokens[at].to_uppercase().as_str() {
            "FUNCTION" => "function",
            "TRIGGER" => "trigger",
            _ => "procedure",
        };
        let rest = tokens[at + 1..].join(" ");
        let name_end = rest
            .find(|c: char| c == '(' || c.is_whitespace())
            .unwrap_or(rest.len());
        let name = Self::unquote(rest[..name_end].rsplit('.').next().unwrap_or(""));
        if name.is_empty() {
            return None;
        }
        let after = &rest[name_end..];
        let parameters = after
            .split(',')
            .filter_map(|part| {
                let words: Vec<&str> = part
                    .trim()
                    .trim_start_matches('(')
                    .split_whitespace()
                    .collect();
                let word = match words.first().map(|word| word.to_uppercase()) {
                    Some(mode) if matches!(mode.as_str(), "IN" | "OUT" | "INOUT") => words.get(1),
                    _ => words.first(),
                }?;
                let parameter = Self::unquote(word.trim_end_matches(')'));
                (!parameter.is_empty()
                    && !matches!(
                        parameter.to_uppercase().as_str(),
                        "AS" | "BEGIN" | "RETURNS"
                    ))
                .then_some(parameter)
            })
            .collect();
        Some((kind, name, parameters))
    }

    /// `CALL p(...)`, `EXEC p ...` and `EXECUTE p`: the grammar does not read them, so the words are.
    fn text_calls(node: Node<'_>, cx: &mut Cx<'_>) {
        let text = cx.text(node);
        let mut found = Vec::new();
        let mut words = text
            .split(|c: char| c.is_whitespace() || c == ';' || c == '(')
            .filter(|word| !word.is_empty())
            .peekable();
        while let Some(word) = words.next() {
            if matches!(word.to_uppercase().as_str(), "CALL" | "EXEC" | "EXECUTE")
                && let Some(target) = words.peek()
            {
                let name = Self::unquote(target.rsplit('.').next().unwrap_or(""));
                if !name.is_empty() && !name.starts_with('@') {
                    found.push(name);
                }
            }
        }
        let pos = pos_of(node);
        for name in found {
            cx.access(vec![name], AccessKind::Call, pos);
        }
    }

    // ---- statements ------------------------------------------------------------------------------------------

    /// One statement: which tables it uses, then the columns it reads and writes, and the functions it calls.
    fn analyse(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns) {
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
    fn collect_tables(node: Node<'_>, cx: &Cx<'_>, tables: &mut Tables, deleting: bool) {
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

    fn is_bound(cx: &Cx<'_>, name: &str) -> bool {
        cx.facts.locals.get(&cx.owner()).is_some_and(|names| {
            names.contains(name) || names.contains(name.trim_start_matches('@'))
        })
    }

    /// The table a column belongs to: the one its qualifier names, else the only table of the statement that has it.
    fn column_table(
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

    fn touch(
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
    fn field_parts(field: Node<'_>, cx: &Cx<'_>) -> Option<(Option<String>, String)> {
        let name = Self::unquote(cx.text(field.child_by_field_name("name")?));
        let qualifier = children(field)
            .into_iter()
            .find(|child| child.kind() == "object_reference")
            .and_then(|reference| Self::name_of(reference, cx));
        Some((qualifier, name))
    }

    fn emit(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns, tables: &mut Tables) {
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
