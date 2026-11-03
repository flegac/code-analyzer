//! The layers of the parser: what each module may depend on, and what stays out of the REST server's HTTP layer.
//! A new dependency fails the test: it is a decision to take on purpose, and to write in `MAY_USE`.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

/// The modules of the library, from the bottom (`graph`) to the top (`server`): each may use only those listed.
const MAY_USE: &[(&str, &[&str])] = &[
    ("graph", &[]),
    ("facts", &["graph", "lang"]),
    ("scip", &["facts"]),
    ("library", &["lang"]),
    ("lang", &["facts", "graph", "resolve"]),
    ("resolve", &["facts", "graph", "lang", "library", "scip"]),
    ("walk", &["lang"]),
    ("projects", &["facts", "graph", "lang"]),
    ("audit", &["graph"]),
    ("incremental", &["facts", "graph", "lang", "projects", "scip", "walk"]),
    ("server", &["audit", "graph", "incremental", "lang", "walk"]),
];

/// The files of the server that speak HTTP; the others are services that know nothing of it.
const HTTP_LAYER: &[&str] = &["api.rs", "ws.rs"];

fn sources(folder: &Path, found: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(folder).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            sources(&path, found);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            found.push(path);
        }
    }
}

fn module_of(src: &Path, file: &Path) -> Option<String> {
    let first = file.strip_prefix(src).ok()?.components().next()?.as_os_str().to_str()?.trim_end_matches(".rs").to_string();
    MAY_USE.iter().any(|(name, _)| *name == first).then_some(first)
}

/// The modules each module of the library names with `crate::module`.
fn uses() -> BTreeMap<String, BTreeSet<String>> {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    sources(&src, &mut files);
    let known: BTreeSet<&str> = MAY_USE.iter().map(|(name, _)| *name).collect();
    let mut found: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for file in files {
        let Some(module) = module_of(&src, &file) else { continue };
        for line in fs::read_to_string(&file).unwrap().lines() {
            let line = line.trim_start();
            if line.starts_with("//") {
                continue;
            }
            for (at, _) in line.match_indices("crate::") {
                let name: String = line[at + 7..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
                if known.contains(name.as_str()) && name != module {
                    found.entry(module.clone()).or_default().insert(name);
                }
            }
        }
    }
    found
}

#[test]
fn each_module_uses_only_the_modules_below_it() {
    let found = uses();
    let mut unexpected = Vec::new();
    for (module, used) in &found {
        let allowed: BTreeSet<&str> = MAY_USE.iter().find(|(name, _)| name == module).map(|(_, list)| list.iter().copied().collect()).unwrap_or_default();
        for name in used {
            if !allowed.contains(name.as_str()) {
                unexpected.push(format!("{module} -> {name}"));
            }
        }
    }
    assert!(unexpected.is_empty(), "dependencies the layers do not allow: {unexpected:?}");
}

#[test]
fn nothing_but_the_server_knows_the_server() {
    let found = uses();
    let users: Vec<&String> = found.iter().filter(|(module, used)| module.as_str() != "server" && used.contains("server")).map(|(module, _)| module).collect();
    assert!(users.is_empty(), "modules that use the server: {users:?}");
}

#[test]
fn only_the_http_layer_of_the_server_uses_axum() {
    let server = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/server");
    let mut files = Vec::new();
    sources(&server, &mut files);
    let leaks: Vec<String> = files
        .iter()
        .filter(|file| !HTTP_LAYER.iter().any(|name| file.file_name().is_some_and(|actual| actual == *name)))
        .filter(|file| fs::read_to_string(file).unwrap().contains("axum"))
        .map(|file| file.display().to_string())
        .collect();
    assert!(leaks.is_empty(), "services of the server that speak HTTP: {leaks:?}");
}
