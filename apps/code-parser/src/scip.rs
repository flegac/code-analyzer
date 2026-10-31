//! Reads SCIP indexes (`index.scip`, produced by rust-analyzer, scip-typescript, scip-python...).
//!
//! SCIP gives exact name resolution: each use of a symbol points at the same symbol string as its
//! definition. It is used to *refine* the syntactic analysis: the tree-sitter pass still decides
//! what is read, written or called, SCIP only tells which definition a name designates.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use anyhow::{Context, Result};
use protobuf::Message;
use scip::types::Index;

use crate::facts::Pos;

const DEFINITION_ROLE: i32 = 1;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScipLookup {
    /// The name at this position designates a symbol defined here.
    Definition { file: String, pos: Pos },
    /// The name designates a symbol defined outside the indexed code.
    External,
    /// The index says nothing about this position.
    Unknown,
}

#[derive(Debug, Default)]
pub struct ScipIndex {
    /// file -> (line, column) -> symbol, for every occurrence of a global symbol
    occurrences: HashMap<String, HashMap<(u32, u32), String>>,
    /// symbol -> (file, line, column) of its definition
    definitions: HashMap<String, (String, u32, u32)>,
}

impl ScipIndex {
    /// Adds the occurrences of an index file; document paths are made relative to `root`.
    pub fn load(&mut self, path: &Path, root: &Path) -> Result<()> {
        let bytes = fs::read(path).with_context(|| format!("reading {}", path.display()))?;
        let index = Index::parse_from_bytes(&bytes)
            .with_context(|| format!("decoding {}", path.display()))?;
        let prefix = project_prefix(&index.metadata.project_root, root);

        for document in &index.documents {
            let file = relative(&document.relative_path, &prefix);
            for occurrence in &document.occurrences {
                self.add(
                    &file,
                    &occurrence.range,
                    &occurrence.symbol,
                    occurrence.symbol_roles,
                );
            }
        }
        Ok(())
    }

    /// Records one occurrence; `range` is SCIP's `[line, column, ...]`, zero-based.
    pub fn add(&mut self, file: &str, range: &[i32], symbol: &str, roles: i32) {
        if symbol.is_empty() || symbol.starts_with("local ") || range.len() < 3 {
            return;
        }
        let (Ok(line), Ok(col)) = (u32::try_from(range[0]), u32::try_from(range[1])) else {
            return;
        };

        self.occurrences
            .entry(file.to_owned())
            .or_default()
            .insert((line, col), symbol.to_owned());
        if roles & DEFINITION_ROLE != 0 {
            self.definitions
                .insert(symbol.to_owned(), (file.to_owned(), line, col));
        }
    }

    pub fn lookup(&self, file: &str, pos: Pos) -> ScipLookup {
        let Some(symbol) = self
            .occurrences
            .get(file)
            .and_then(|at| at.get(&(pos.line, pos.col)))
        else {
            return ScipLookup::Unknown;
        };
        match self.definitions.get(symbol) {
            Some((file, line, col)) => ScipLookup::Definition {
                file: file.clone(),
                pos: Pos {
                    line: *line,
                    col: *col,
                },
            },
            None => ScipLookup::External,
        }
    }

    pub fn occurrence_count(&self) -> usize {
        self.occurrences.values().map(HashMap::len).sum()
    }
}

/// `file:///C:/Users/me/repo` -> `c:/users/me/repo`: comparable with an absolute path.
fn normalize(path: &str) -> String {
    let slashed = path.replace('\\', "/");
    let bytes = slashed.as_bytes();
    let without_root = if bytes.len() > 2 && bytes[0] == b'/' && bytes[2] == b':' {
        &slashed[1..]
    } else {
        &slashed[..]
    };
    without_root.trim_end_matches('/').to_lowercase()
}

/// Folder of the parsed root inside the indexed project (empty when they are the same).
fn project_prefix(project_root: &str, root: &Path) -> String {
    let base = normalize(project_root.strip_prefix("file://").unwrap_or(project_root));
    let Ok(absolute) = std::path::absolute(root) else {
        return String::new();
    };
    let absolute = normalize(&absolute.to_string_lossy());
    match absolute.strip_prefix(&base) {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => rest.trim_matches('/').to_owned(),
        _ => String::new(),
    }
}

fn relative(document: &str, prefix: &str) -> String {
    let document = document.replace('\\', "/");
    if prefix.is_empty() {
        return document;
    }
    let with_slash = format!("{prefix}/");
    if document.to_lowercase().starts_with(&with_slash) {
        document[with_slash.len()..].to_owned()
    } else {
        document
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_a_use_to_its_definition() {
        let mut index = ScipIndex::default();
        index.add(
            "src/a.rs",
            &[3, 7, 12],
            "rust-analyzer cargo demo 0.1.0 a/Foo#",
            DEFINITION_ROLE,
        );
        index.add(
            "src/b.rs",
            &[10, 4, 7],
            "rust-analyzer cargo demo 0.1.0 a/Foo#",
            8,
        );
        index.add(
            "src/b.rs",
            &[11, 4, 7],
            "rust-analyzer cargo std 1.0.0 vec/Vec#",
            8,
        );
        index.add("src/b.rs", &[12, 0, 1], "local 3", 8);

        assert_eq!(
            index.lookup("src/b.rs", Pos { line: 10, col: 4 }),
            ScipLookup::Definition {
                file: "src/a.rs".into(),
                pos: Pos { line: 3, col: 7 }
            }
        );
        assert_eq!(
            index.lookup("src/b.rs", Pos { line: 11, col: 4 }),
            ScipLookup::External
        );
        assert_eq!(
            index.lookup("src/b.rs", Pos { line: 12, col: 0 }),
            ScipLookup::Unknown
        );
        assert_eq!(index.occurrence_count(), 3);
    }

    #[test]
    fn finds_the_parsed_folder_inside_the_indexed_project() {
        let project = std::env::current_dir().unwrap();
        let slashed = project.to_string_lossy().replace('\\', "/");
        let uri = if slashed.starts_with('/') {
            format!("file://{slashed}")
        } else {
            format!("file:///{slashed}")
        };

        let prefix = project_prefix(&uri, &project.join("apps").join("tool"));

        assert_eq!(prefix, "apps/tool");
        assert_eq!(relative("apps/tool/src/lib.rs", &prefix), "src/lib.rs");
        assert_eq!(relative("other/lib.rs", &prefix), "other/lib.rs");
        assert_eq!(project_prefix(&uri, &project), "");
    }
}
