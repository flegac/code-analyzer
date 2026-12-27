//! The layers of the parser: what each module may depend on, and what stays out of the REST server's HTTP layer.
//! A new dependency fails the test: it is a decision to take on purpose, and to write in `MAY_USE`.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

/// The modules of the library, from the bottom (`graph`) to the top (`server`): each may use only those listed.
const MAY_USE: &[(&str, &[&str])] = &[
    ("graph", &[]),
    ("language", &[]),
    ("facts", &["graph", "language"]),
    ("scip", &["facts"]),
    ("library", &["lang"]),
    ("lang", &["facts", "graph", "language", "resolve"]),
    ("resolve", &["facts", "graph", "lang", "library", "scip"]),
    ("walk", &["lang"]),
    ("projects", &["facts", "graph", "lang"]),
    ("audit", &["graph"]),
    (
        "incremental",
        &["facts", "graph", "lang", "projects", "scip", "walk"],
    ),
    ("server", &["audit", "graph", "incremental", "lang", "walk"]),
];

/// The parts of the REST server, as a hexagon: each may use only those listed. The services are the core and know
/// the ports, never the adapters; only `api` speaks HTTP. `server/mod.rs` wires adapters to services and is free.
const SERVER_LAYERS: &[(&str, &[&str])] = &[
    ("model", &[]),
    ("port", &["model"]),
    ("adapter", &["model", "port"]),
    ("service", &["model", "port"]),
    ("api", &["model", "port", "service"]),
];

const HTTP_LAYER: &str = "api";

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
    let first = file
        .strip_prefix(src)
        .ok()?
        .components()
        .next()?
        .as_os_str()
        .to_str()?
        .trim_end_matches(".rs")
        .to_string();
    MAY_USE
        .iter()
        .any(|(name, _)| *name == first)
        .then_some(first)
}

/// The modules each module of the library names with `crate::module`.
fn uses() -> BTreeMap<String, BTreeSet<String>> {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    sources(&src, &mut files);
    let known: BTreeSet<&str> = MAY_USE.iter().map(|(name, _)| *name).collect();
    let mut found: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for file in files {
        let Some(module) = module_of(&src, &file) else {
            continue;
        };
        for line in fs::read_to_string(&file).unwrap().lines() {
            let line = line.trim_start();
            if line.starts_with("//") {
                continue;
            }
            for (at, _) in line.match_indices("crate::") {
                let name: String = line[at + 7..]
                    .chars()
                    .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                    .collect();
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
        let allowed: BTreeSet<&str> = MAY_USE
            .iter()
            .find(|(name, _)| name == module)
            .map(|(_, list)| list.iter().copied().collect())
            .unwrap_or_default();
        for name in used {
            if !allowed.contains(name.as_str()) {
                unexpected.push(format!("{module} -> {name}"));
            }
        }
    }
    assert!(
        unexpected.is_empty(),
        "dependencies the layers do not allow: {unexpected:?}"
    );
}

#[test]
fn nothing_but_the_server_knows_the_server() {
    let found = uses();
    let users: Vec<&String> = found
        .iter()
        .filter(|(module, used)| module.as_str() != "server" && used.contains("server"))
        .map(|(module, _)| module)
        .collect();
    assert!(users.is_empty(), "modules that use the server: {users:?}");
}

/// The layer of a file of the server: its first folder or file name under `src/server`.
fn layer_of(server: &Path, file: &Path) -> Option<String> {
    let first = file
        .strip_prefix(server)
        .ok()?
        .components()
        .next()?
        .as_os_str()
        .to_str()?
        .trim_end_matches(".rs")
        .to_string();
    SERVER_LAYERS
        .iter()
        .any(|(name, _)| *name == first)
        .then_some(first)
}

fn server_files() -> (PathBuf, Vec<PathBuf>) {
    let server = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/server");
    let mut files = Vec::new();
    sources(&server, &mut files);
    (server, files)
}

#[test]
fn only_the_http_layer_of_the_server_uses_axum() {
    let (server, files) = server_files();
    let leaks: Vec<String> = files
        .iter()
        .filter(|file| layer_of(&server, file).as_deref() != Some(HTTP_LAYER))
        .filter(|file| fs::read_to_string(file).unwrap().contains("axum"))
        .map(|file| file.display().to_string())
        .collect();
    assert!(
        leaks.is_empty(),
        "files outside the api layer that speak HTTP: {leaks:?}"
    );
}

#[test]
fn each_layer_of_the_server_uses_only_the_layers_below_it() {
    let (server, files) = server_files();
    let mut unexpected = Vec::new();
    for file in files {
        let Some(layer) = layer_of(&server, &file) else {
            continue;
        };
        let allowed: &[&str] = SERVER_LAYERS
            .iter()
            .find(|(name, _)| *name == layer)
            .map_or(&[], |(_, list)| list);
        let text = fs::read_to_string(&file).unwrap();
        // the tests of a part may build the adapters they need
        let code = text.split("#[cfg(test)]").next().unwrap_or_default();
        if file.file_name().is_some_and(|name| name == "tests.rs") {
            continue;
        }
        for line in code.lines() {
            let line = line.trim_start();
            if line.starts_with("//") {
                continue;
            }
            for (at, _) in line.match_indices("crate::server::") {
                let name: String = line[at + 15..]
                    .chars()
                    .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                    .collect();
                let known = SERVER_LAYERS.iter().any(|(n, _)| *n == name);
                if known && name != layer && !allowed.contains(&name.as_str()) {
                    unexpected.push(format!("{layer} -> {name} ({})", file.display()));
                }
            }
        }
    }
    assert!(
        unexpected.is_empty(),
        "dependencies the server layers do not allow: {unexpected:?}"
    );
}
