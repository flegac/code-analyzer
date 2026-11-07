//! Views, functions, procedures and triggers, and the calls in their text.

use super::*;

impl SqlSyntax {
    pub(super) fn view(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns) {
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

    pub(super) fn function(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns) {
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
    pub(super) fn bind(cx: &mut Cx<'_>, name: &str) {
        cx.bind_local(name);
        cx.bind_local(name.trim_start_matches('@'));
    }

    /// The outermost statements of a body, each read on its own.
    pub(super) fn statements(node: Node<'_>, cx: &mut Cx<'_>, columns: &Columns) {
        for child in children(node) {
            if child.kind() == "statement" {
                Self::analyse(child, cx, columns);
            } else {
                Self::statements(child, cx, columns);
            }
        }
    }

    /// A procedure, function or trigger of MySQL or T-SQL, named from the text in front of its body.
    pub(super) fn routine(
        extent: Node<'_>,
        body: Node<'_>,
        start: usize,
        cx: &mut Cx<'_>,
        columns: &Columns,
    ) {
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
    pub(super) fn header_of(header: &str) -> Option<(&'static str, String, Vec<String>)> {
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
    pub(super) fn text_calls(node: Node<'_>, cx: &mut Cx<'_>) {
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
}
