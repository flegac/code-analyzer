//! Supported languages: file detection, module naming and the per-language conventions
//! the resolver needs. Syntax-tree walking lives in the sub-modules.

mod common;
mod python;
mod rust;
mod typescript;

use std::path::Path;

use clap::ValueEnum;
use tree_sitter::{Language, Parser, Tree};

use crate::facts::FileFacts;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, ValueEnum)]
pub enum Lang {
    Python,
    #[value(name = "typescript", aliases = ["ts", "javascript", "js"])]
    TypeScript,
    Rust,
}

impl Lang {
    pub const ALL: [Lang; 3] = [Lang::Python, Lang::TypeScript, Lang::Rust];

    pub fn name(self) -> &'static str {
        match self {
            Self::Python => "python",
            Self::TypeScript => "typescript",
            Self::Rust => "rust",
        }
    }

    /// Language of a file, from its extension. Declaration files and minified bundles are skipped.
    pub fn from_path(path: &Path) -> Option<Self> {
        let file_name = path.file_name()?.to_str()?;
        if file_name.ends_with(".d.ts") || file_name.ends_with(".min.js") {
            return None;
        }
        match path.extension()?.to_str()? {
            "py" => Some(Self::Python),
            "ts" | "tsx" | "mts" | "cts" | "js" | "jsx" | "mjs" | "cjs" => Some(Self::TypeScript),
            "rs" => Some(Self::Rust),
            _ => None,
        }
    }

    /// Names designating the enclosing instance or type.
    pub fn self_names(self) -> &'static [&'static str] {
        match self {
            Self::Python => &["self", "cls"],
            Self::TypeScript => &["this"],
            Self::Rust => &["self", "Self"],
        }
    }

    /// Methods that modify their receiver, so `self.items.push(x)` writes `items`.
    pub fn is_mutator(self, method: &str) -> bool {
        let names: &[&str] = match self {
            Self::Python => &[
                "append",
                "extend",
                "insert",
                "remove",
                "pop",
                "clear",
                "update",
                "add",
                "discard",
                "setdefault",
                "sort",
                "reverse",
                "popitem",
                "appendleft",
                "popleft",
                "extendleft",
            ],
            Self::TypeScript => &[
                "push",
                "pop",
                "shift",
                "unshift",
                "splice",
                "sort",
                "reverse",
                "fill",
                "set",
                "delete",
                "add",
                "clear",
                "copyWithin",
                "update",
            ],
            Self::Rust => &[
                "push",
                "push_str",
                "push_back",
                "push_front",
                "pop",
                "pop_back",
                "pop_front",
                "insert",
                "remove",
                "clear",
                "extend",
                "retain",
                "truncate",
                "drain",
                "sort",
                "sort_by",
                "sort_by_key",
                "dedup",
                "entry",
                "get_mut",
                "iter_mut",
                "swap",
                "append",
                "resize",
                "set",
                "take",
                "replace",
            ],
        };
        names.contains(&method)
    }
}

/// Dotted module id of a Python file: `pkg/mod.py` -> `pkg.mod`, `pkg/__init__.py` -> `pkg`.
pub fn python_module(rel: &str) -> (String, bool) {
    let stem = rel.strip_suffix(".py").unwrap_or(rel);
    let mut parts: Vec<&str> = stem.split('/').collect();
    let is_package = parts.last() == Some(&"__init__");
    if is_package {
        parts.pop();
    }
    if parts.is_empty() {
        return ("__init__".to_owned(), true);
    }
    (parts.join("."), is_package)
}

const TYPESCRIPT_EXTENSIONS: [&str; 8] =
    [".tsx", ".ts", ".mts", ".cts", ".jsx", ".js", ".mjs", ".cjs"];

/// Removes a script extension from a path or import specifier.
pub fn strip_script_extension(path: &str) -> &str {
    TYPESCRIPT_EXTENSIONS
        .iter()
        .find_map(|extension| path.strip_suffix(extension))
        .unwrap_or(path)
}

/// Dotted module id of a TypeScript / JavaScript file: `src/app/a.service.ts` -> `src.app.a.service`.
pub fn typescript_module(rel: &str) -> String {
    strip_script_extension(rel)
        .split('/')
        .collect::<Vec<_>>()
        .join(".")
}

/// Module id and crate prefix of a Rust file. The crate is the nearest folder holding a
/// `Cargo.toml`; `src/` is dropped, `mod.rs` stands for its folder and `lib.rs` for the crate.
pub fn rust_module(rel: &str, root: &Path) -> (String, Vec<String>) {
    let segments: Vec<&str> = rel.split('/').collect();
    let crate_depth = (0..segments.len())
        .rev()
        .find(|&depth| {
            root.join(segments[..depth].join("/"))
                .join("Cargo.toml")
                .is_file()
        })
        .unwrap_or(0);
    let prefix: Vec<String> = segments[..crate_depth]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();

    let mut inner = &segments[crate_depth..];
    if inner.first() == Some(&"src") {
        inner = &inner[1..];
    }
    let (file, dirs) = match inner.split_last() {
        Some((file, dirs)) => (file.strip_suffix(".rs").unwrap_or(file), dirs),
        None => ("", &[][..]),
    };

    let mut path: Vec<String> = dirs.iter().map(|s| (*s).to_owned()).collect();
    let has_library = root
        .join(segments[..segments.len() - 1].join("/"))
        .join("lib.rs")
        .is_file();
    match file {
        "mod" => {}
        "lib" if dirs.is_empty() => {}
        "main" if dirs.is_empty() && !has_library => {}
        other => path.push(other.to_owned()),
    }

    let mut id: Vec<String> = prefix.clone();
    id.extend(path);
    if id.is_empty() {
        id.push("crate".to_owned());
    }
    (id.join("."), prefix)
}

fn grammar(lang: Lang, rel: &str) -> Language {
    match lang {
        Lang::Python => tree_sitter_python::LANGUAGE.into(),
        Lang::Rust => tree_sitter_rust::LANGUAGE.into(),
        Lang::TypeScript
            if rel.ends_with(".ts") || rel.ends_with(".mts") || rel.ends_with(".cts") =>
        {
            tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into()
        }
        Lang::TypeScript => tree_sitter_typescript::LANGUAGE_TSX.into(),
    }
}

/// Parses a file, reusing the edited `old` tree when there is one; `None` when the grammar cannot be loaded.
pub fn parse(lang: Lang, rel: &str, source: &[u8], old: Option<&Tree>) -> Option<Tree> {
    let mut parser = Parser::new();
    parser.set_language(&grammar(lang, rel)).ok()?;
    parser.parse(source, old)
}

/// Parses one file and extracts its facts; `None` when the grammar cannot be loaded or parsing fails.
pub fn extract(lang: Lang, rel: &str, source: &[u8], root: &Path) -> Option<FileFacts> {
    let tree = parse(lang, rel, source, None)?;
    Some(facts_of(lang, rel, source, root, &tree))
}

/// The facts of a file whose syntax tree is already built.
pub fn facts_of(lang: Lang, rel: &str, source: &[u8], root: &Path, tree: &Tree) -> FileFacts {
    let lines = u32::try_from(source.split(|&byte| byte == b'\n').count()).unwrap_or(u32::MAX);
    let mut facts = match lang {
        Lang::Python => {
            let (module, is_package) = python_module(rel);
            let mut facts = FileFacts::new(rel.to_owned(), module, lang, lines);
            facts.is_package = is_package;
            facts
        }
        Lang::TypeScript => FileFacts::new(rel.to_owned(), typescript_module(rel), lang, lines),
        Lang::Rust => {
            let (module, prefix) = rust_module(rel, root);
            let mut facts = FileFacts::new(rel.to_owned(), module, lang, lines);
            facts.crate_prefix = prefix;
            facts
        }
    };

    let mut cx = common::Cx::new(source, &mut facts);
    match lang {
        Lang::Python => python::extract(tree.root_node(), &mut cx),
        Lang::TypeScript => typescript::extract(tree.root_node(), &mut cx),
        Lang::Rust => rust::extract(tree.root_node(), &mut cx),
    }
    facts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_languages() {
        assert_eq!(Lang::from_path(Path::new("a/b.py")), Some(Lang::Python));
        assert_eq!(
            Lang::from_path(Path::new("a/b.tsx")),
            Some(Lang::TypeScript)
        );
        assert_eq!(Lang::from_path(Path::new("a/b.d.ts")), None);
        assert_eq!(Lang::from_path(Path::new("a/b.rs")), Some(Lang::Rust));
        assert_eq!(Lang::from_path(Path::new("a/b.txt")), None);
    }

    #[test]
    fn names_modules() {
        assert_eq!(python_module("pkg/mod.py"), ("pkg.mod".to_owned(), false));
        assert_eq!(python_module("pkg/__init__.py"), ("pkg".to_owned(), true));
        assert_eq!(
            typescript_module("src/app/a.service.ts"),
            "src.app.a.service"
        );
    }

    #[test]
    fn names_rust_modules_without_cargo_manifest() {
        let root = Path::new("/definitely/not/there");
        assert_eq!(rust_module("src/lib.rs", root).0, "crate");
        assert_eq!(rust_module("src/graph.rs", root).0, "graph");
        assert_eq!(rust_module("src/lang/mod.rs", root).0, "lang");
        assert_eq!(rust_module("src/lang/python.rs", root).0, "lang.python");
    }

    #[test]
    fn knows_mutators() {
        assert!(Lang::Python.is_mutator("append"));
        assert!(Lang::Rust.is_mutator("push"));
        assert!(!Lang::TypeScript.is_mutator("map"));
    }
}
