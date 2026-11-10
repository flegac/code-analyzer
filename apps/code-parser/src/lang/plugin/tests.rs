//! Golden tests: the facts the plugins extract from fixtures against the facts recorded from the hand-written
//! extractors the plugins replaced (`tests/fixtures/<file>.facts`).

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use super::Plugin;
use super::registry::embedded_assets;
use crate::facts::FileFacts;
use crate::lang::Lang;

fn lines(facts: &FileFacts) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    out.insert(format!(
        "module {} package={}",
        facts.module, facts.is_package
    ));
    for def in &facts.defs {
        // the signature came after the recorded facts
        let attrs: std::collections::BTreeMap<_, _> = def
            .attrs
            .iter()
            .filter(|(key, _)| key.as_str() != "signature")
            .collect();
        out.insert(format!(
            "def {} {:?} name={} parent={:?} lines={}-{} at={}:{} attrs={:?}",
            def.path,
            def.kind,
            def.name,
            def.parent,
            def.line,
            def.end_line,
            def.name_pos.line,
            def.name_pos.col,
            attrs
        ));
    }
    for import in &facts.imports {
        out.insert(format!("import {import:?}"));
    }
    for access in &facts.accesses {
        out.insert(format!(
            "access in={:?} {:?} {} at={}:{}",
            access.owner,
            access.kind,
            access.chain.join("."),
            access.pos.line,
            access.pos.col
        ));
    }
    for (owner, names) in &facts.locals {
        for name in names {
            out.insert(format!("local {owner:?} {name}"));
        }
    }
    for inherit in &facts.inherits {
        out.insert(format!(
            "inherit {} {:?} {}",
            inherit.owner,
            inherit.kind,
            inherit.target.join(".")
        ));
    }
    for type_ref in &facts.type_refs {
        out.insert(format!(
            "typeref {} {}",
            type_ref.owner,
            type_ref.target.join(".")
        ));
    }
    out
}

fn read_fixture(fixture: &str) -> Vec<u8> {
    fs::read(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(fixture),
    )
    .unwrap()
}

fn golden_path(fixture: &str) -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(format!("{fixture}.facts"))
}

fn queried(lang: Lang, rel: &str, source: &[u8]) -> BTreeSet<String> {
    lines(
        &lang
            .extract(rel, source, Path::new("/definitely/not/there"))
            .unwrap(),
    )
}

/// The facts the query-based extraction finds in a fixture are those recorded from the extractor it replaced
/// (`tests/fixtures/<fixture>.facts`), but for the `improvements`: facts the native extractor missed.
fn same_facts(lang: Lang, rel: &str, fixture: &str, improvements: &[&str]) {
    let source = read_fixture(fixture);
    let expected: BTreeSet<String> = fs::read_to_string(golden_path(fixture))
        .unwrap()
        .lines()
        .map(str::to_owned)
        .collect();
    let found = queried(lang, rel, &source);
    let missing: Vec<_> = expected.difference(&found).collect();
    let extra: Vec<_> = found
        .difference(&expected)
        .filter(|line| !improvements.iter().any(|known| line.contains(known)))
        .collect();
    assert!(
        missing.is_empty() && extra.is_empty(),
        "{fixture}\nrecorded and not found:\n  {}\nfound and not recorded:\n  {}",
        missing
            .iter()
            .map(|s| s.as_str())
            .collect::<Vec<_>>()
            .join("\n  "),
        extra
            .iter()
            .map(|s| s.as_str())
            .collect::<Vec<_>>()
            .join("\n  ")
    );
}

#[test]
fn java_queries_match_the_recorded_facts() {
    // the native extractor skipped the index of `customers[count]`
    same_facts(
        Lang::Java,
        "src/com/x/Shop.java",
        "java/Shop.java",
        &["Read count at=39:18"],
    );
}

#[test]
fn python_queries_match_the_recorded_facts() {
    // the native extractor skipped the index of `items[item.id]`
    same_facts(
        Lang::Python,
        "pkg/shop.py",
        "python/shop.py",
        &["Read item.id at=64:24"],
    );
}

/// Prints the syntax tree of a file: `TREE=id TREE_FILE=f.ext cargo test show_tree -- --ignored --nocapture`.
#[test]
#[ignore]
fn show_tree() {
    let (Ok(id), Ok(file)) = (std::env::var("TREE"), std::env::var("TREE_FILE")) else {
        return;
    };
    let lang = Lang::find(&id).unwrap();
    let source = fs::read(&file).unwrap();
    let plugin = super::registry::Registry::plugin(lang);
    let tree = plugin.parse(&file, &source, None).unwrap();
    println!("{}", tree.root_node().to_sexp().replace(") (", ")\n("));
}

#[test]
fn typescript_queries_match_the_recorded_facts() {
    // the native extractor skipped the index of `list[idx]`
    same_facts(
        Lang::TypeScript,
        "src/app/counter.ts",
        "typescript/counter.ts",
        &["Read idx at=24:7"],
    );
}

#[test]
fn rust_queries_match_the_recorded_facts() {
    same_facts(Lang::Rust, "src/counter.rs", "rust/counter.rs", &[]);
}

#[test]
fn cpp_queries_match_the_recorded_facts() {
    same_facts(
        Lang::Cpp,
        "src/engine.cpp",
        "cpp/engine.cpp",
        &["Read r at=23:30"],
    );
}

#[test]
fn glsl_queries_match_the_recorded_facts() {
    same_facts(
        Lang::Glsl,
        "shaders/light.frag",
        "glsl/light.frag",
        &["Read LIGHTS at=13:21"],
    );
}

#[test]
fn slang_queries_match_the_recorded_facts() {
    same_facts(Lang::Slang, "shaders/shade.slang", "slang/shade.slang", &[]);
}

/// Builds the embedded plugins and prints why one is refused: `cargo test check_plugins -- --ignored --nocapture`.
#[test]
#[ignore]
fn check_plugins() {
    for id in [
        "python",
        "typescript",
        "rust",
        "java",
        "cpp",
        "glsl",
        "slang",
        "sql",
    ] {
        match Plugin::build(embedded_assets(id), true) {
            Ok(_) => println!("{id}: ok"),
            Err(error) => println!("{id}: {error}"),
        }
    }
}
