//! Source file discovery: gitignore-aware, restricted to the supported languages.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use ignore::WalkBuilder;
use ignore::overrides::OverrideBuilder;

use crate::lang::Lang;

/// Folders never worth parsing, even outside a git repository.
const SKIPPED_DIRECTORIES: [&str; 9] = [
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "__pycache__",
    ".venv",
    "venv",
    ".angular",
];

#[derive(Debug, Clone)]
pub struct WalkOptions {
    /// Empty means every supported language.
    pub langs: Vec<Lang>,
    /// Globs of paths to skip, relative to the root.
    pub excludes: Vec<String>,
    pub respect_ignore_files: bool,
    pub max_bytes: u64,
}

#[derive(Debug, Clone)]
pub struct SourceFile {
    pub path: PathBuf,
    /// Relative to the root, `/` separated.
    pub rel: String,
    pub lang: Lang,
}

#[derive(Debug, Default)]
pub struct Discovered {
    pub files: Vec<SourceFile>,
    pub too_large: usize,
}

pub fn discover(root: &Path, options: &WalkOptions) -> Result<Discovered> {
    let mut overrides = OverrideBuilder::new(root);
    for glob in &options.excludes {
        overrides
            .add(&format!("!{glob}"))
            .with_context(|| format!("invalid exclude glob {glob:?}"))?;
    }

    let respect = options.respect_ignore_files;
    let walker = WalkBuilder::new(root)
        .hidden(true)
        .ignore(respect)
        .git_ignore(respect)
        .git_global(respect)
        .git_exclude(respect)
        .require_git(false)
        .overrides(overrides.build()?)
        .filter_entry(|entry| {
            let is_dir = entry.file_type().is_some_and(|kind| kind.is_dir());
            let name = entry.file_name().to_string_lossy().into_owned();
            !(is_dir && SKIPPED_DIRECTORIES.contains(&name.as_str()))
        })
        .build();

    let mut found = Discovered::default();
    for entry in walker {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                eprintln!("warning: {error}");
                continue;
            }
        };
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        let Some(lang) = Lang::from_path(entry.path()) else {
            continue;
        };
        if !options.langs.is_empty() && !options.langs.contains(&lang) {
            continue;
        }
        if entry
            .metadata()
            .is_ok_and(|meta| meta.len() > options.max_bytes)
        {
            found.too_large += 1;
            continue;
        }
        let rel = relative_path(root, entry.path());
        found.files.push(SourceFile {
            path: entry.into_path(),
            rel,
            lang,
        });
    }

    found.files.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(found)
}

fn relative_path(root: &Path, path: &Path) -> String {
    let relative = path.strip_prefix(root).unwrap_or(path);
    relative
        .components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn options() -> WalkOptions {
        WalkOptions {
            langs: Vec::new(),
            excludes: Vec::new(),
            respect_ignore_files: true,
            max_bytes: 1024,
        }
    }

    #[test]
    fn finds_supported_files_and_skips_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("pkg")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules/lib")).unwrap();
        fs::write(dir.path().join("pkg/a.py"), "x = 1").unwrap();
        fs::write(dir.path().join("pkg/b.txt"), "no").unwrap();
        fs::write(dir.path().join("node_modules/lib/c.js"), "var c").unwrap();
        fs::write(dir.path().join("big.rs"), "x".repeat(4096)).unwrap();

        let found = discover(dir.path(), &options()).unwrap();

        assert_eq!(
            found
                .files
                .iter()
                .map(|f| f.rel.as_str())
                .collect::<Vec<_>>(),
            ["pkg/a.py"]
        );
        assert_eq!(found.too_large, 1);
    }

    #[test]
    fn honours_language_filter_and_excludes() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.py"), "").unwrap();
        fs::write(dir.path().join("b.rs"), "").unwrap();
        fs::write(dir.path().join("c.rs"), "").unwrap();

        let only_rust = WalkOptions {
            langs: vec![Lang::Rust],
            excludes: vec!["c.rs".into()],
            ..options()
        };
        let found = discover(dir.path(), &only_rust).unwrap();

        assert_eq!(
            found
                .files
                .iter()
                .map(|f| f.rel.as_str())
                .collect::<Vec<_>>(),
            ["b.rs"]
        );
    }
}
