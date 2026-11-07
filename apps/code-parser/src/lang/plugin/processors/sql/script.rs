//! What a script remembers while it is read: the tables in scope, the names given to its routines and the text helpers.

use super::*;

/// The tables a statement names, by the name they go by (an alias, or the table itself).
#[derive(Default)]
pub(super) struct Tables {
    pub(super) by_name: HashMap<String, String>,
    /// In order of appearance, without repeats.
    pub(super) order: Vec<String>,
    /// The tables the statement writes.
    pub(super) written: HashSet<String>,
    /// Tables a column was recorded for.
    pub(super) touched: HashSet<String>,
    /// Tables a column was written in.
    pub(super) written_columns: HashSet<String>,
}

impl Tables {
    pub(super) fn add(&mut self, table: &str, alias: Option<&str>) {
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
pub(super) struct Script {
    pub(super) count: usize,
    pub(super) used: HashSet<String>,
    pub(super) loaded: HashSet<String>,
    pub(super) unresolved: Vec<String>,
}

impl Script {
    pub(super) fn name(&mut self, title: Option<String>) -> String {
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
pub(super) fn heading(lead: &str) -> Option<String> {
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

pub(super) const EXCERPT_LINES: usize = 24;
pub(super) const EXCERPT_WIDTH: usize = 100;

/// The first lines of a statement, without the indentation it shares, each cut to a readable width.
pub(super) fn excerpt(statement: &str) -> String {
    let lines: Vec<&str> = statement
        .lines()
        .filter(|line| !line.trim().is_empty())
        .collect();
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
            let line = if index == 0 {
                line.trim_start()
            } else {
                &line[indent.min(line.len() - line.trim_start().len())..]
            };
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
pub(super) fn reference_stem(column: &str) -> Option<&str> {
    let stem = column
        .strip_suffix("_id")
        .or_else(|| column.strip_suffix("id"))?;
    let stem = stem.trim_end_matches('_');
    (stem.len() > 1).then_some(stem)
}

/// A name without its plural, to match `categories` with `category_id`.
pub(super) fn singular(name: &str) -> String {
    let name = name.to_lowercase();
    match name.strip_suffix("ies") {
        Some(stem) => format!("{stem}y"),
        None => name.strip_suffix('s').unwrap_or(&name).to_owned(),
    }
}
