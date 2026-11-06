//! Supported languages: file detection, module naming and the per-language conventions the resolver needs.
//! A language is a plugin (see `plugin`): data loaded by a registry.

mod common;
pub(crate) mod id;
mod pg_dump;
mod plugin;
mod sql_recovery;

use std::path::Path;

use tree_sitter::Tree;

use crate::facts::FileFacts;

use self::plugin::Plugin;
use self::plugin::manifest::Resolution;
pub use self::plugin::{Assets, MANIFEST_FILE, PluginError, PluginInfo, Registry, manifest};

pub use self::id::Lang;

impl std::fmt::Debug for Lang {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.name())
    }
}

impl std::str::FromStr for Lang {
    type Err = String;

    fn from_str(name: &str) -> Result<Self, String> {
        Self::find(name).ok_or_else(|| {
            let known: Vec<&str> = Self::all().iter().map(|lang| lang.name()).collect();
            format!("unknown language {name:?}; known: {}", known.join(", "))
        })
    }
}

impl Lang {
    /// The languages currently accepting files.
    pub fn all() -> Vec<Lang> {
        Registry::langs()
    }

    /// A language by id or alias.
    pub fn find(name: &str) -> Option<Lang> {
        Registry::find(name)
    }

    fn plugin(self) -> std::sync::Arc<Plugin> {
        Registry::plugin(self)
    }

    pub fn name(self) -> &'static str {
        self.plugin().name
    }

    /// How imports of this language are mapped onto files and definitions.
    pub fn resolution(self) -> Resolution {
        self.plugin().manifest.resolution
    }

    /// C-like languages share their syntax tree vocabulary, their `#include` and their global scope.
    pub fn is_c_like(self) -> bool {
        self.resolution() == Resolution::CInclude
    }

    /// Language of a file, from its name. Declaration files and minified bundles are skipped.
    pub fn from_path(path: &Path) -> Option<Self> {
        Registry::of_file(path)
    }

    /// Languages where a bare name inside a method may be a member of the enclosing type.
    pub fn has_implicit_this(self) -> bool {
        self.plugin().manifest.conventions.implicit_this
    }

    /// Languages where a name not imported can still be a definition of another file (same package, header).
    pub fn has_global_scope(self) -> bool {
        self.plugin().manifest.conventions.global_scope
    }

    /// Names designating the enclosing instance or type.
    pub fn is_self_name(self, name: &str) -> bool {
        self.plugin()
            .manifest
            .conventions
            .self_names
            .iter()
            .any(|candidate| candidate == name)
    }

    /// Methods that modify their receiver, so `self.items.push(x)` writes `items`.
    pub fn is_mutator(self, method: &str) -> bool {
        self.plugin()
            .manifest
            .conventions
            .mutators
            .iter()
            .any(|candidate| candidate == method)
    }

    /// A path or import specifier without the suffix the language drops from module names (`.ts`).
    pub fn strip_module_suffix(self, path: &str) -> String {
        self.plugin().strip_suffix(path).to_owned()
    }

    /// Parses a file, reusing the edited `old` tree when there is one; `None` when the grammar cannot be loaded.
    pub fn parse(self, rel: &str, source: &[u8], old: Option<&Tree>) -> Option<Tree> {
        self.plugin().parse(rel, source, old)
    }

    /// Parses one file and extracts its facts; `None` when the grammar cannot be loaded or parsing fails.
    pub fn extract(self, rel: &str, source: &[u8], root: &Path) -> Option<FileFacts> {
        let source = if self == Lang::Sql {
            pg_dump::readable(source)
        } else {
            std::borrow::Cow::Borrowed(source)
        };
        let mut tree = self.parse(rel, &source, None)?;
        if self == Lang::Sql {
            tree = self.recovered(rel, &source, tree);
        }
        Some(self.facts_of(rel, &source, root, &tree))
    }

    /// The tree of a SQL script read again without the prose that hid statements, when that leaves fewer errors.
    fn recovered(self, rel: &str, source: &[u8], tree: Tree) -> Tree {
        let Some(blanked) = sql_recovery::blanked(source, &tree) else {
            return tree;
        };
        match self.parse(rel, &blanked, None) {
            Some(again) if sql_recovery::errors(&again) < sql_recovery::errors(&tree) => again,
            _ => tree,
        }
    }

    /// The facts of a file whose syntax tree is already built.
    pub fn facts_of(self, rel: &str, source: &[u8], root: &Path, tree: &Tree) -> FileFacts {
        self.plugin().facts_of(self, rel, source, root, tree)
    }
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
        let root = Path::new("/definitely/not/there");
        let module = |lang: Lang, rel: &str| {
            let facts = lang.extract(rel, b"", root).unwrap();
            (facts.module, facts.is_package)
        };
        assert_eq!(
            module(Lang::Python, "pkg/mod.py"),
            ("pkg.mod".to_owned(), false)
        );
        assert_eq!(
            module(Lang::Python, "pkg/__init__.py"),
            ("pkg".to_owned(), true)
        );
        assert_eq!(
            module(Lang::Python, "__init__.py"),
            ("__init__".to_owned(), true)
        );
        assert_eq!(
            module(Lang::TypeScript, "src/app/a.service.ts"),
            ("src.app.a.service".to_owned(), false)
        );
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
            lang.extract(rel, source.as_bytes(), Path::new("/definitely/not/there"))
                .expect("parsed")
        }

        fn facts_of_bytes(lang: Lang, rel: &str, source: &[u8]) -> FileFacts {
            lang.extract(rel, source, Path::new("/definitely/not/there"))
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
            assert_eq!(
                declared(Lang::Rust, "a.rs", rust, "Counter"),
                text("struct")
            );
            assert_eq!(declared(Lang::Rust, "a.rs", rust, "Shape"), text("trait"));
            assert_eq!(declared(Lang::Rust, "a.rs", rust, "Mode"), text("enum"));
            assert_eq!(declared(Lang::Rust, "a.rs", rust, "Counter/n"), None);
            let java = "interface Shop {}\nclass Cart {}";
            assert_eq!(
                declared(Lang::Java, "Shop.java", java, "Shop"),
                text("interface")
            );
            assert_eq!(
                declared(Lang::Java, "Shop.java", java, "Cart"),
                text("class")
            );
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
        fn sql_scripts_of_queries_give_one_function_per_query_named_after_its_comment() {
            let source = "-- Who is the senior most employee?\nSELECT title FROM employee ORDER BY levels DESC;\n\nSELECT * FROM invoice;\n";
            let graph = graph(&[(Lang::Sql, "q.sql", source)]);
            let query = |name: &str| {
                graph
                    .nodes
                    .iter()
                    .any(|n| n.name == name && n.kind == NodeKind::Function)
            };
            assert!(query("Who is the senior most employee?"));
            assert!(query("query 2"));
        }

        #[test]
        fn sql_queries_keep_their_text_as_an_attribute() {
            let source = "-- Titles\nSELECT title\n    FROM employee\n    WHERE levels > 3;\n";
            let graph = graph(&[(Lang::Sql, "q.sql", source)]);
            let query = graph.nodes.iter().find(|n| n.name == "Titles").unwrap();
            assert_eq!(
                query.attrs.get("code"),
                Some(&AttrValue::Text("SELECT title\nFROM employee\nWHERE levels > 3".into()))
            );
        }

        #[test]
        fn sql_scripts_keep_the_queries_that_follow_a_prose_line() {
            let source = "Query set 1\n\n-- Titles\nSELECT title FROM employee;\n";
            let graph = graph(&[(Lang::Sql, "q.sql", source)]);
            assert!(
                graph
                    .nodes
                    .iter()
                    .any(|n| n.name == "Titles" && n.kind == NodeKind::Function)
            );
        }

        #[test]
        fn sql_resolves_a_foreign_key_whose_target_is_cut_by_the_grammar() {
            let source = "CREATE TABLE a (id INT);\nCREATE TABLE b (a_id INT);\nALTER TABLE b ADD FOREIGN KEY (a_id) REFERENCES a;\n";
            let graph = graph(&[(Lang::Sql, "f.sql", source)]);
            assert!(has_edge(&graph, "f::b/a_id", "f::a", EdgeKind::TypeOf));
        }

        #[test]
        fn sql_reads_the_tables_of_a_with_query() {
            let source =
                "CREATE TABLE t (id INT);\nWITH x AS (SELECT id FROM t) SELECT * FROM x;\n";
            let graph = graph(&[(Lang::Sql, "w.sql", source)]);
            assert!(graph.nodes.iter().any(|n| n.kind == NodeKind::Function));
        }

        #[test]
        fn sql_writes_a_loaded_table_once() {
            let source =
                "CREATE TABLE t (id INT);\nINSERT INTO t VALUES (1);\nINSERT INTO t VALUES (2);\n";
            let graph = graph(&[(Lang::Sql, "i.sql", source)]);
            let loads = graph
                .nodes
                .iter()
                .filter(|n| n.name == "load t" && n.kind == NodeKind::Function)
                .count();
            assert_eq!(loads, 1);
            assert!(has_edge(&graph, "i::load t", "i::t", EdgeKind::Writes));
        }

        #[test]
        fn sql_links_columns_named_after_a_table_when_no_foreign_key_says_so() {
            let source = "CREATE TABLE categories (id INT);\nCREATE TABLE products (id INT, category_id INT, parent_id INT, products_id INT);\n";
            let graph = graph(&[(Lang::Sql, "n.sql", source)]);
            assert!(has_edge(
                &graph,
                "n::products/category_id",
                "n::categories",
                EdgeKind::TypeOf
            ));
            assert!(!has_edge(
                &graph,
                "n::products/products_id",
                "n::products",
                EdgeKind::TypeOf
            ));
        }

        #[test]
        fn sql_names_each_query_after_the_note_right_above_it_and_links_it_to_what_it_uses() {
            let source = "CREATE TABLE employee (title TEXT, levels INT);\nCREATE TABLE invoice (total INT, billing_country TEXT);\n\n/* Question Set 1 - Easy */\n\n/* Q1: Who is the senior most employee? */\nSELECT title FROM employee ORDER BY levels DESC LIMIT 1;\n\n/* Q2: Which countries have the most invoices? */\nSELECT COUNT(*) AS c, billing_country FROM invoice GROUP BY billing_country;\n\nUPDATE invoice SET total = 0;\n";
            let graph = graph(&[(Lang::Sql, "q.sql", source)]);
            let id = |name: &str| format!("q::{name}");
            let names: Vec<_> = graph
                .nodes
                .iter()
                .filter(|n| n.kind == NodeKind::Function)
                .map(|n| n.name.as_str())
                .collect();
            assert_eq!(
                names,
                [
                    "Q1: Who is the senior most employee?",
                    "Q2: Which countries have the most invoices?",
                    "query 3"
                ]
            );
            assert!(has_edge(
                &graph,
                &id("Q1: Who is the senior most employee?"),
                "q::employee/title",
                EdgeKind::Reads
            ));
            assert!(has_edge(
                &graph,
                &id("query 3"),
                "q::invoice/total",
                EdgeKind::Writes
            ));
        }

        #[test]
        fn sql_reads_the_tables_of_a_postgres_archive() {
            let mut archive = b"PGDMP\x01\x0e\x00\xff".to_vec();
            archive.extend_from_slice(b"\x00 CREATE TABLE public.album (\n    album_id integer NOT NULL,\n    title text\n);\n\x00");
            let facts = facts_of_bytes(Lang::Sql, "music.sql", &archive);
            assert!(
                facts
                    .def("album")
                    .is_some_and(|d| d.kind == NodeKind::Class)
            );
            assert!(facts.def("album/title").is_some());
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
