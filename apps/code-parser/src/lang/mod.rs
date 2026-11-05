//! Supported languages: file detection, module naming and the per-language conventions
//! the resolver needs. Syntax-tree walking lives in the sub-modules.

mod c_family;
mod common;
mod java;
mod python;
mod rust;
mod sql;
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
    Java,
    /// C and C++ (headers included).
    #[value(name = "cpp", aliases = ["c", "c++", "cc"])]
    Cpp,
    Glsl,
    #[value(name = "slang", aliases = ["hlsl"])]
    Slang,
    /// SQL scripts: tables, columns, views and stored routines.
    Sql,
}

impl Lang {
    pub const ALL: [Lang; 8] = [
        Lang::Python,
        Lang::TypeScript,
        Lang::Rust,
        Lang::Java,
        Lang::Cpp,
        Lang::Glsl,
        Lang::Slang,
        Lang::Sql,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Python => "python",
            Self::TypeScript => "typescript",
            Self::Rust => "rust",
            Self::Java => "java",
            Self::Cpp => "cpp",
            Self::Glsl => "glsl",
            Self::Slang => "slang",
            Self::Sql => "sql",
        }
    }

    /// C-like languages share their syntax tree vocabulary, their `#include` and their global scope.
    pub fn is_c_like(self) -> bool {
        matches!(self, Self::Cpp | Self::Glsl | Self::Slang)
    }

    /// Languages where a bare name inside a method may be a member of the enclosing type.
    pub fn has_implicit_this(self) -> bool {
        matches!(self, Self::Java | Self::Cpp | Self::Slang)
    }

    /// Languages where a name not imported can still be a definition of another file (same package, header).
    pub fn has_global_scope(self) -> bool {
        self.is_c_like() || matches!(self, Self::Java | Self::Sql)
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
            "java" => Some(Self::Java),
            "c" | "h" | "cc" | "cpp" | "cxx" | "hh" | "hpp" | "hxx" | "ipp" | "inl" | "tpp" => {
                Some(Self::Cpp)
            }
            "glsl" | "vert" | "frag" | "geom" | "comp" | "tesc" | "tese" => Some(Self::Glsl),
            "slang" | "hlsl" | "hlsli" => Some(Self::Slang),
            "sql" | "psql" | "pgsql" | "ddl" => Some(Self::Sql),
            _ => None,
        }
    }

    /// Names designating the enclosing instance or type.
    pub fn self_names(self) -> &'static [&'static str] {
        match self {
            Self::Python => &["self", "cls"],
            Self::TypeScript => &["this"],
            Self::Rust => &["self", "Self"],
            Self::Java => &["this", "super"],
            Self::Cpp | Self::Slang => &["this"],
            Self::Glsl | Self::Sql => &[],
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
            Self::Java => &[
                "add",
                "addAll",
                "addFirst",
                "addLast",
                "put",
                "putAll",
                "putIfAbsent",
                "remove",
                "removeAll",
                "removeIf",
                "clear",
                "set",
                "push",
                "pop",
                "poll",
                "offer",
                "sort",
                "append",
                "insert",
                "setLength",
                "retainAll",
                "replaceAll",
            ],
            Self::Cpp => &[
                "push_back",
                "push_front",
                "pop_back",
                "pop_front",
                "emplace",
                "emplace_back",
                "emplace_front",
                "insert",
                "erase",
                "clear",
                "resize",
                "reserve",
                "assign",
                "append",
                "swap",
                "fill",
                "reset",
                "push",
                "pop",
            ],
            Self::Glsl | Self::Slang | Self::Sql => &[],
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

/// Dotted module id of a Java file: `src/main/java/com/x/Foo.java` -> `src.main.java.com.x.Foo`.
pub fn java_module(rel: &str) -> String {
    rel.strip_suffix(".java").unwrap_or(rel).replace('/', ".")
}

/// Dotted module id of a SQL file: `db/schema.sql` -> `db.schema`.
pub fn sql_module(rel: &str) -> String {
    let stem = rel.rsplit_once('.').map_or(rel, |(stem, _)| stem);
    stem.replace('/', ".")
}

/// Module id of a C-like file: the path with dots, extension kept so `foo.h` and `foo.cpp` stay apart.
pub fn c_like_module(rel: &str) -> String {
    rel.replace('/', ".")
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
        Lang::Java => tree_sitter_java::LANGUAGE.into(),
        Lang::Cpp => tree_sitter_cpp::LANGUAGE.into(),
        Lang::Glsl => tree_sitter_glsl::LANGUAGE_GLSL.into(),
        Lang::Slang => tree_sitter_slang::LANGUAGE_SLANG.into(),
        Lang::Sql => tree_sitter_sequel::LANGUAGE.into(),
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
        Lang::Java => FileFacts::new(rel.to_owned(), java_module(rel), lang, lines),
        Lang::Sql => FileFacts::new(rel.to_owned(), sql_module(rel), lang, lines),
        Lang::Cpp | Lang::Glsl | Lang::Slang => {
            FileFacts::new(rel.to_owned(), c_like_module(rel), lang, lines)
        }
    };

    let mut cx = common::Cx::new(source, &mut facts);
    match lang {
        Lang::Python => python::extract(tree.root_node(), &mut cx),
        Lang::TypeScript => typescript::extract(tree.root_node(), &mut cx),
        Lang::Rust => rust::extract(tree.root_node(), &mut cx),
        Lang::Java => java::extract(tree.root_node(), &mut cx),
        Lang::Sql => sql::extract(tree.root_node(), &mut cx),
        Lang::Cpp | Lang::Glsl | Lang::Slang => c_family::extract(tree.root_node(), &mut cx),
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

    mod languages {
        use super::*;
        use crate::facts::AccessKind;
        use crate::graph::{AttrValue, CodeGraph, EdgeKind, Generator, Meta, NodeKind};

        fn facts(lang: Lang, rel: &str, source: &str) -> FileFacts {
            extract(
                lang,
                rel,
                source.as_bytes(),
                Path::new("/definitely/not/there"),
            )
            .expect("parsed")
        }

        fn graph(files: &[(Lang, &str, &str)]) -> CodeGraph {
            let facts: Vec<FileFacts> = files
                .iter()
                .map(|(lang, rel, source)| facts(*lang, rel, source))
                .collect();
            crate::resolve::build_graph(
                &facts,
                None,
                Meta {
                    name: "t".into(),
                    languages: vec![],
                    root: ".".into(),
                    generator: Generator {
                        name: "code-parser".into(),
                        version: "0".into(),
                    },
                    generated_at: String::new(),
                    revision: None,
                    format: 0,
                },
            )
        }

        fn has_edge(graph: &CodeGraph, source: &str, target: &str, kind: EdgeKind) -> bool {
            graph
                .edges
                .iter()
                .any(|e| e.source == source && e.target == target && e.kind == kind)
        }

        const JAVA: &str = r#"
package com.x;
import java.util.List;
import com.x.model.Item;
public class Shop extends Base implements Open {
    private int count = 0;
    private List<Item> items;
    public Shop(int c) { this.count = c; }
    public void add(Item i) { items.add(i); count++; refresh(); Util.run(this); new Item(1).go(); }
    void refresh() { int local = count; }
    enum Mode { A, B }
}
"#;

        #[test]
        fn java_defines_types_members_and_imports() {
            let facts = facts(Lang::Java, "src/com/x/Shop.java", JAVA);
            assert_eq!(facts.module, "src.com.x.Shop");
            let kinds: Vec<_> = facts
                .defs
                .iter()
                .map(|d| (d.path.as_str(), d.kind))
                .collect();
            assert!(kinds.contains(&("Shop", NodeKind::Class)));
            assert!(kinds.contains(&("Shop/count", NodeKind::Field)));
            assert!(kinds.contains(&("Shop/add", NodeKind::Method)));
            assert!(kinds.contains(&("Shop/Mode", NodeKind::Enum)));
            assert!(kinds.contains(&("Shop/Mode/A", NodeKind::Constant)));
            assert!(facts.imports.iter().any(|i| i.module == "java.util.List"));
            assert_eq!(facts.inherits.len(), 2);
            assert_eq!(facts.inherits[0].kind, EdgeKind::Extends);
            assert_eq!(facts.inherits[1].kind, EdgeKind::Implements);
        }

        #[test]
        fn types_know_the_keyword_that_declares_them() {
            let declared = |lang: Lang, rel: &str, source: &str, path: &str| -> Option<AttrValue> {
                facts(lang, rel, source)
                    .defs
                    .into_iter()
                    .find(|def| def.path == path)
                    .and_then(|def| def.attrs.get("declared").cloned())
            };
            let text = |word: &str| Some(AttrValue::Text(word.to_owned()));
            let rust = "struct Counter { n: u32 }\ntrait Shape { fn area(&self) -> u32; }\nenum Mode { A }";
            assert_eq!(declared(Lang::Rust, "a.rs", rust, "Counter"), text("struct"));
            assert_eq!(declared(Lang::Rust, "a.rs", rust, "Shape"), text("trait"));
            assert_eq!(declared(Lang::Rust, "a.rs", rust, "Mode"), text("enum"));
            assert_eq!(declared(Lang::Rust, "a.rs", rust, "Counter/n"), None);
            let java = "interface Shop {}\nclass Cart {}";
            assert_eq!(declared(Lang::Java, "Shop.java", java, "Shop"), text("interface"));
            assert_eq!(declared(Lang::Java, "Shop.java", java, "Cart"), text("class"));
        }

        #[test]
        fn java_records_accesses() {
            let facts = facts(Lang::Java, "Shop.java", JAVA);
            let has = |owner: &str, chain: &[&str], kind: AccessKind| {
                facts
                    .accesses
                    .iter()
                    .any(|a| a.owner == owner && a.kind == kind && a.chain == chain)
            };
            assert!(has("Shop/Shop", &["this", "count"], AccessKind::Write));
            assert!(has("Shop/add", &["items", "add"], AccessKind::Call));
            assert!(has("Shop/add", &["count"], AccessKind::Write));
            assert!(has("Shop/add", &["refresh"], AccessKind::Call));
            assert!(has("Shop/add", &["Util", "run"], AccessKind::Call));
            assert!(has("Shop/add", &["Item"], AccessKind::Call));
            assert!(has("Shop/add", &["Item", "go"], AccessKind::Call));
        }

        #[test]
        fn java_links_files_through_imports_and_packages() {
            let graph = graph(&[
                (
                    Lang::Java,
                    "src/com/x/Shop.java",
                    "package com.x;\nimport com.x.model.Item;\nimport java.util.List;\nclass Shop extends Base {\n void add(Item i) { i.price(); helper(); }\n void helper() {}\n}",
                ),
                (
                    Lang::Java,
                    "src/com/x/Base.java",
                    "package com.x;\nclass Base {}",
                ),
                (
                    Lang::Java,
                    "src/com/x/model/Item.java",
                    "package com.x.model;\npublic class Item { public int price() { return 1; } }",
                ),
            ]);
            assert!(has_edge(
                &graph,
                "src.com.x.Shop",
                "src.com.x.model.Item",
                EdgeKind::Imports
            ));
            assert!(has_edge(
                &graph,
                "src.com.x.Shop::Shop",
                "src.com.x.Base::Base",
                EdgeKind::Extends
            ));
            assert!(has_edge(
                &graph,
                "src.com.x.Shop::Shop/add",
                "src.com.x.Shop::Shop/helper",
                EdgeKind::Calls
            ));
            let external = graph
                .nodes
                .iter()
                .find(|n| n.id == "java.util")
                .expect("external package");
            assert_eq!(external.origin, crate::graph::Origin::External);
        }

        const CPP: &str = r#"
#include <vector>
#include "shop.h"
namespace ns {
class Shop : public Base {
public:
  int count;
  void add(int x);
  int total() { return count; }
};
}
void ns::Shop::add(int x) { count += x; helper(x); this->count = 1; items.push_back(x); }
int helper(int a) { return a; }
enum class Color { Red };
const int LIMIT = 3;
"#;

        #[test]
        fn cpp_defines_classes_methods_and_functions() {
            let facts = facts(Lang::Cpp, "src/shop.cpp", CPP);
            assert_eq!(facts.module, "src.shop.cpp");
            let kinds: Vec<_> = facts
                .defs
                .iter()
                .map(|d| (d.path.as_str(), d.kind))
                .collect();
            assert!(kinds.contains(&("Shop", NodeKind::Class)));
            assert!(kinds.contains(&("Shop/count", NodeKind::Field)));
            assert!(kinds.contains(&("Shop/total", NodeKind::Method)));
            assert!(
                kinds.contains(&("Shop/add", NodeKind::Method)),
                "out-of-class definition"
            );
            assert!(kinds.contains(&("helper", NodeKind::Function)));
            assert!(kinds.contains(&("Color/Red", NodeKind::Constant)));
            assert!(kinds.contains(&("LIMIT", NodeKind::Constant)));
            assert!(
                !kinds.iter().any(|(path, _)| path.contains("ns")),
                "namespaces are flattened"
            );
            assert_eq!(facts.inherits[0].target, ["Base"]);
            let modules: Vec<_> = facts.imports.iter().map(|i| i.module.as_str()).collect();
            assert_eq!(modules, ["vector", "shop.h"]);
        }

        #[test]
        fn cpp_records_accesses() {
            let facts = facts(Lang::Cpp, "shop.cpp", CPP);
            let has = |chain: &[&str], kind: AccessKind| {
                facts
                    .accesses
                    .iter()
                    .any(|a| a.owner == "Shop/add" && a.kind == kind && a.chain == chain)
            };
            assert!(has(&["count"], AccessKind::Write));
            assert!(has(&["helper"], AccessKind::Call));
            assert!(has(&["this", "count"], AccessKind::Write));
            assert!(has(&["items", "push_back"], AccessKind::Call));
        }

        #[test]
        fn cpp_resolves_names_through_headers_and_out_of_class_methods() {
            let graph = graph(&[
                (
                    Lang::Cpp,
                    "src/shop.h",
                    "class Shop { public: int count; void add(int x); };",
                ),
                (
                    Lang::Cpp,
                    "src/shop.cpp",
                    "#include \"shop.h\"\n#include <vector>\nvoid Shop::add(int x) { count = x; helper(); }\nvoid helper() {}",
                ),
                (
                    Lang::Cpp,
                    "src/main.cpp",
                    "#include \"shop.h\"\nint main() { Shop s; s.add(1); helper(); }",
                ),
            ]);
            assert!(has_edge(
                &graph,
                "src.shop.cpp",
                "src.shop.h",
                EdgeKind::Imports
            ));
            assert!(has_edge(
                &graph,
                "src.shop.cpp::Shop/add",
                "src.shop.h::Shop/count",
                EdgeKind::Writes
            ));
            assert!(has_edge(
                &graph,
                "src.shop.cpp::Shop/add",
                "src.shop.cpp::helper",
                EdgeKind::Calls
            ));
            assert!(has_edge(
                &graph,
                "src.main.cpp::main",
                "src.shop.cpp::helper",
                EdgeKind::Calls
            ));
            let vector = graph
                .nodes
                .iter()
                .find(|n| n.id == "vector")
                .expect("external header");
            assert_eq!(
                vector.attrs.get("libraryKind"),
                Some(&crate::graph::AttrValue::Text("standard".into()))
            );
        }

        #[test]
        fn glsl_defines_structs_functions_and_globals() {
            let facts = facts(
                Lang::Glsl,
                "shaders/a.frag",
                "#version 450\nuniform sampler2D tex;\nin vec2 uv;\nstruct Light { vec3 pos; float k; };\nconst float PI = 3.14;\nfloat sq(float x) { return x * x; }\nvoid main() { Light l; l.k = sq(uv.x); }",
            );
            assert_eq!(facts.module, "shaders.a.frag");
            let kinds: Vec<_> = facts
                .defs
                .iter()
                .map(|d| (d.path.as_str(), d.kind))
                .collect();
            assert!(kinds.contains(&("tex", NodeKind::Variable)));
            assert!(kinds.contains(&("Light", NodeKind::Class)));
            assert!(kinds.contains(&("Light/k", NodeKind::Field)));
            assert!(kinds.contains(&("PI", NodeKind::Constant)));
            assert!(kinds.contains(&("sq", NodeKind::Function)));
            assert!(kinds.contains(&("main", NodeKind::Function)));
            assert!(
                facts
                    .accesses
                    .iter()
                    .any(|a| a.owner == "main" && a.chain == ["sq"] && a.kind == AccessKind::Call)
            );
        }

        #[test]
        fn slang_defines_interfaces_and_resolves_imports() {
            let graph = graph(&[
                (
                    Lang::Slang,
                    "shaders/main.slang",
                    "import lighting;\nstruct Light : ILight { float k; float get() { return k; } };\n[shader(\"compute\")] void main(uint3 tid : SV_DispatchThreadID) { Light l; float v = shade(l.k); }",
                ),
                (
                    Lang::Slang,
                    "shaders/lighting.slang",
                    "interface ILight { float get(); }\nfloat shade(float k) { return k; }",
                ),
            ]);
            let interface = graph
                .nodes
                .iter()
                .find(|n| n.id == "shaders.lighting.slang::ILight")
                .expect("interface");
            assert_eq!(interface.kind, NodeKind::Interface);
            assert!(has_edge(
                &graph,
                "shaders.main.slang",
                "shaders.lighting.slang",
                EdgeKind::Imports
            ));
            assert!(has_edge(
                &graph,
                "shaders.main.slang::Light",
                "shaders.lighting.slang::ILight",
                EdgeKind::Extends
            ));
            assert!(has_edge(
                &graph,
                "shaders.main.slang::main",
                "shaders.lighting.slang::shade",
                EdgeKind::Calls
            ));
        }

        #[test]
        fn glsl_interface_blocks_are_types_with_an_instance() {
            let facts = facts(
                Lang::Glsl,
                "a.glsl",
                "uniform Ubo { mat4 viewProj; } ubo;\nbuffer Data { float vals[]; };\nvoid main() { mat4 m = ubo.viewProj; }",
            );
            let kinds: Vec<_> = facts
                .defs
                .iter()
                .map(|d| (d.path.as_str(), d.kind))
                .collect();
            assert!(kinds.contains(&("Ubo", NodeKind::Class)));
            assert!(kinds.contains(&("Ubo/viewProj", NodeKind::Field)));
            assert!(kinds.contains(&("ubo", NodeKind::Variable)));
            assert!(
                kinds.contains(&("vals", NodeKind::Variable)),
                "an anonymous block declares globals"
            );
            assert!(
                facts
                    .type_refs
                    .iter()
                    .any(|t| t.owner == "ubo" && t.target == ["Ubo"])
            );
        }

        #[test]
        fn slang_extensions_and_buffers() {
            let graph = graph(&[(
                Lang::Slang,
                "a.slang",
                "struct Light { float k; }\nextension Light { float twice() { return k * 2; } }\nConstantBuffer<Light> gLight;\nfloat use() { return gLight.twice(); }",
            )]);
            let ids: Vec<&str> = graph.nodes.iter().map(|n| n.id.as_str()).collect();
            assert!(ids.contains(&"a.slang::Light/twice"));
            assert!(ids.contains(&"a.slang::gLight"));
            assert!(has_edge(
                &graph,
                "a.slang::gLight",
                "a.slang::Light",
                EdgeKind::TypeOf
            ));
            assert!(has_edge(
                &graph,
                "a.slang::use",
                "a.slang::Light/twice",
                EdgeKind::Calls
            ));
        }

        const SQL: &str = r#"
CREATE TABLE customer (id SERIAL PRIMARY KEY, name VARCHAR(50) NOT NULL, email TEXT UNIQUE);
CREATE TABLE orders (
  id INT PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customer(id),
  total NUMERIC(10,2)
);
CREATE VIEW big AS SELECT c.name, o.total FROM customer c JOIN orders o ON o.customer_id = c.id WHERE o.total > 100;
CREATE FUNCTION add_order(cid INT, amt NUMERIC) RETURNS INT AS $$
BEGIN
  INSERT INTO orders (customer_id, total) VALUES (cid, amt);
  UPDATE customer SET name = upper(name) WHERE id = cid;
  RETURN 1;
END;
$$ LANGUAGE plpgsql;
DELIMITER //
CREATE PROCEDURE bump(IN cid INT)
BEGIN
  UPDATE customer SET name = 'x' WHERE id = cid;
  SELECT COUNT(*) FROM orders o WHERE o.customer_id = cid;
  CALL add_order(cid, 1);
END //
DELIMITER ;
"#;

        #[test]
        fn sql_defines_tables_columns_and_routines() {
            let facts = facts(Lang::Sql, "db/schema.sql", SQL);
            assert_eq!(facts.module, "db.schema");
            let kinds: Vec<_> = facts
                .defs
                .iter()
                .map(|d| (d.path.as_str(), d.kind))
                .collect();
            assert!(kinds.contains(&("customer", NodeKind::Class)));
            assert!(kinds.contains(&("customer/name", NodeKind::Field)));
            assert!(kinds.contains(&("orders/customer_id", NodeKind::Field)));
            assert!(kinds.contains(&("big", NodeKind::Function)));
            assert!(kinds.contains(&("add_order", NodeKind::Function)));
            assert!(kinds.contains(&("bump", NodeKind::Function)));
            let column = facts.def("orders/customer_id").expect("column");
            assert_eq!(
                column.attrs.get("dataType"),
                Some(&AttrValue::Text("int".into()))
            );
            assert_eq!(
                column.attrs.get("key"),
                Some(&AttrValue::Text("foreign".into()))
            );
            assert_eq!(
                facts.def("customer/id").and_then(|d| d.attrs.get("key")),
                Some(&AttrValue::Text("primary".into()))
            );
        }

        #[test]
        fn sql_links_columns_to_the_tables_they_reference_and_routines_to_the_columns_they_use() {
            let graph = graph(&[(Lang::Sql, "db/schema.sql", SQL)]);
            let id = |path: &str| format!("db.schema::{path}");
            let edge =
                |source: &str, target: &str, kind| has_edge(&graph, &id(source), &id(target), kind);
            assert!(edge("orders/customer_id", "customer", EdgeKind::TypeOf));
            assert!(edge("big", "customer/name", EdgeKind::Reads));
            assert!(edge("big", "orders/total", EdgeKind::Reads));
            assert!(edge("add_order", "orders/customer_id", EdgeKind::Writes));
            assert!(edge("add_order", "orders/total", EdgeKind::Writes));
            assert!(edge("add_order", "customer/name", EdgeKind::Writes));
            assert!(edge("bump", "customer/name", EdgeKind::Writes));
            assert!(edge("bump", "orders/customer_id", EdgeKind::Reads));
            assert!(edge("bump", "add_order", EdgeKind::Calls));
            // the parameter `cid` is no column
            assert!(
                !graph
                    .edges
                    .iter()
                    .any(|e| e.source == id("bump") && e.target.ends_with("/cid"))
            );
        }

        #[test]
        fn sql_reads_t_sql_procedures_and_whole_table_statements() {
            let source = "CREATE TABLE orders (id INT, total INT);\nCREATE PROCEDURE dbo.Purge @limit INT AS\nBEGIN\n  DELETE FROM orders WHERE total < @limit;\n  SELECT * FROM orders;\nEND";
            let graph = graph(&[(Lang::Sql, "p.sql", source)]);
            assert!(
                graph
                    .nodes
                    .iter()
                    .any(|n| n.id == "p::Purge" && n.kind == NodeKind::Function)
            );
            assert!(has_edge(&graph, "p::Purge", "p::orders", EdgeKind::Writes));
            assert!(has_edge(
                &graph,
                "p::Purge",
                "p::orders/total",
                EdgeKind::Reads
            ));
        }

        #[test]
        fn detects_the_new_languages() {
            for (path, lang) in [
                ("a/B.java", Lang::Java),
                ("a/b.cpp", Lang::Cpp),
                ("a/b.h", Lang::Cpp),
                ("a/b.hpp", Lang::Cpp),
                ("a/b.c", Lang::Cpp),
                ("a/b.frag", Lang::Glsl),
                ("a/b.glsl", Lang::Glsl),
                ("a/b.slang", Lang::Slang),
                ("a/b.hlsl", Lang::Slang),
                ("db/schema.sql", Lang::Sql),
            ] {
                assert_eq!(Lang::from_path(Path::new(path)), Some(lang), "{path}");
            }
        }
    }
}
