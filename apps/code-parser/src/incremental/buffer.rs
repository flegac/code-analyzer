//! A parsed file kept in memory, and the edits applied to it.

use super::*;

pub(super) struct Buffer {
    pub(super) lang: Lang,
    pub(super) text: String,
    pub(super) tree: Tree,
    pub(super) facts: FileFacts,
    pub(super) mentions: Mentions,
}

impl Buffer {
    pub(super) fn parse_new(root: &Path, rel: &str, lang: Lang, text: String) -> Option<Self> {
        let tree = lang.parse(rel, text.as_bytes(), None)?;
        let facts = lang.facts_of(rel, text.as_bytes(), root, &tree);
        let mentions = mentions::count(text.as_bytes());
        Some(Self {
            lang,
            text,
            tree,
            facts,
            mentions,
        })
    }

    pub(super) fn read(root: &Path, file: &SourceFile) -> Option<Self> {
        let text = fs::read_to_string(&file.path).ok()?;
        Self::parse_new(root, &file.rel, file.lang, text)
    }

    /// Applies the edits, tells the tree what moved, and reparses from the old tree.
    pub(super) fn apply(
        &mut self,
        root: &Path,
        rel: &str,
        edits: &[TextEdit],
    ) -> Result<(), WorkspaceError> {
        let ordered = validate_edits(&self.text, rel, edits)?;

        // last edit first: the offsets of the earlier ones stay valid
        for edit in ordered.into_iter().rev() {
            let input = input_edit(&self.text, edit);
            self.tree.edit(&input);
            self.text.replace_range(edit.start..edit.end, &edit.text);
        }

        let tree = self
            .lang
            .parse(rel, self.text.as_bytes(), Some(&self.tree))
            .ok_or_else(|| WorkspaceError::Other(format!("cannot parse {rel:?}")))?;
        self.facts = self.lang.facts_of(rel, self.text.as_bytes(), root, &tree);
        self.mentions = mentions::count(self.text.as_bytes());
        self.tree = tree;
        Ok(())
    }

    /// Takes `text` as the new content, as one edit covering what differs.
    pub(super) fn replace(
        &mut self,
        root: &Path,
        rel: &str,
        text: &str,
    ) -> Result<(), WorkspaceError> {
        self.apply(root, rel, &[diff(&self.text, text)])
    }
}

pub(super) fn validate_edits<'a>(
    text: &str,
    rel: &str,
    edits: &'a [TextEdit],
) -> Result<Vec<&'a TextEdit>, WorkspaceError> {
    let mut ordered: Vec<&TextEdit> = edits.iter().collect();
    ordered.sort_by_key(|edit| (edit.start, edit.end));
    let mut previous_end = 0;
    for edit in &ordered {
        let valid = edit.start <= edit.end
            && edit.end <= text.len()
            && text.is_char_boundary(edit.start)
            && text.is_char_boundary(edit.end)
            && edit.start >= previous_end;
        if !valid {
            return Err(WorkspaceError::InvalidEdit(format!(
                "edit {}..{} does not fit in {rel:?} ({} bytes), overlaps another one or cuts a character",
                edit.start,
                edit.end,
                text.len()
            )));
        }
        previous_end = edit.end;
    }
    Ok(ordered)
}

/// `text` with the edits applied, without touching the original.
pub(super) fn apply_edits(
    text: &str,
    rel: &str,
    edits: &[TextEdit],
) -> Result<String, WorkspaceError> {
    let ordered = validate_edits(text, rel, edits)?;
    let mut result = text.to_owned();
    for edit in ordered.into_iter().rev() {
        result.replace_range(edit.start..edit.end, &edit.text);
    }
    Ok(result)
}

/// Byte range of the lines `first..=last` (one-based), trailing newline included.
pub(super) fn line_range(text: &str, first: u32, last: u32) -> (usize, usize) {
    let mut starts = vec![0];
    starts.extend(text.match_indices('\n').map(|(at, _)| at + 1));
    let start = starts
        .get(first.saturating_sub(1) as usize)
        .copied()
        .unwrap_or(text.len());
    let end = starts.get(last as usize).copied().unwrap_or(text.len());
    (start, end.max(start))
}

pub(super) fn diagnostics(tree: &Tree, text: &str) -> Vec<Diagnostic> {
    let mut found = Vec::new();
    let mut cursor = tree.walk();
    collect_problems(&mut cursor, text, &mut found);
    found
}

pub(super) fn collect_problems(
    cursor: &mut TreeCursor<'_>,
    text: &str,
    found: &mut Vec<Diagnostic>,
) {
    let node = cursor.node();
    if found.len() >= MAX_DIAGNOSTICS || !node.has_error() {
        return;
    }
    if node.is_missing() || node.is_error() {
        let start = node.start_position();
        found.push(Diagnostic {
            line: start.row + 1,
            column: start.column + 1,
            message: if node.is_missing() {
                format!("missing {}", node.kind())
            } else {
                "syntax error".to_owned()
            },
            snippet: text.lines().nth(start.row).unwrap_or_default().to_owned(),
        });
        // an error node holds its own symptoms: one report is enough
        if node.is_error() {
            return;
        }
    }
    if cursor.goto_first_child() {
        loop {
            collect_problems(cursor, text, found);
            if !cursor.goto_next_sibling() {
                break;
            }
        }
        cursor.goto_parent();
    }
}

/// The smallest single edit turning `old` into `new`.
pub(super) fn diff(old: &str, new: &str) -> TextEdit {
    let common = old
        .bytes()
        .zip(new.bytes())
        .take_while(|(a, b)| a == b)
        .count();
    let mut start = common;
    while !old.is_char_boundary(start) || !new.is_char_boundary(start) {
        start -= 1;
    }
    let shortest = old.len().min(new.len()) - start;
    let mut suffix = old
        .bytes()
        .rev()
        .zip(new.bytes().rev())
        .take(shortest)
        .take_while(|(a, b)| a == b)
        .count();
    while !old.is_char_boundary(old.len() - suffix) || !new.is_char_boundary(new.len() - suffix) {
        suffix -= 1;
    }
    TextEdit {
        start,
        end: old.len() - suffix,
        text: new[start..new.len() - suffix].to_owned(),
    }
}

pub(super) fn point_at(text: &str, byte: usize) -> Point {
    let before = &text.as_bytes()[..byte];
    let row = before.iter().filter(|&&b| b == b'\n').count();
    let column = before.iter().rev().take_while(|&&b| b != b'\n').count();
    Point { row, column }
}

pub(super) fn advance(from: Point, inserted: &str) -> Point {
    match inserted.rfind('\n') {
        Some(last) => Point {
            row: from.row + inserted.bytes().filter(|&b| b == b'\n').count(),
            column: inserted.len() - last - 1,
        },
        None => Point {
            row: from.row,
            column: from.column + inserted.len(),
        },
    }
}

pub(super) fn input_edit(text: &str, edit: &TextEdit) -> InputEdit {
    let start_position = point_at(text, edit.start);
    InputEdit {
        start_byte: edit.start,
        old_end_byte: edit.end,
        new_end_byte: edit.start + edit.text.len(),
        start_position,
        old_end_position: point_at(text, edit.end),
        new_end_position: advance(start_position, &edit.text),
    }
}
