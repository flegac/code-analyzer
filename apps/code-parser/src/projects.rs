//! Sub-projects of a code base: the folders holding a manifest (`Cargo.toml`, `package.json`...). A repository
//! with a Rust crate and a web app is two projects; each node of the graph then names the one it belongs to.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;

use crate::facts::FileFacts;
use crate::graph::{AttrValue, CodeGraph, NodeKind};

/// The files that make a folder a project of its own.
const MANIFESTS: [&str; 12] = [
    "Cargo.toml",
    "package.json",
    "pyproject.toml",
    "setup.py",
    "setup.cfg",
    "Pipfile",
    "go.mod",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "composer.json",
    "Package.swift",
];

/// Name of the attribute of a node holding its project.
pub const ATTRIBUTE: &str = "project";

/// The folders holding a manifest, as paths relative to the parsed root (`""` is the root itself).
#[derive(Debug, Default)]
pub struct Projects {
    roots: BTreeSet<String>,
    root_name: String,
}

impl Projects {
    /// Looks for manifests in the folders of the parsed files.
    pub fn detect(root: &Path, name: &str, files: &[FileFacts]) -> Self {
        let folders: BTreeSet<&str> = files
            .iter()
            .flat_map(|file| ancestors(&file.file))
            .collect();
        let roots = folders
            .into_iter()
            .filter(|folder| {
                MANIFESTS
                    .iter()
                    .any(|manifest| root.join(folder).join(manifest).is_file())
            })
            .map(str::to_owned)
            .collect();
        Self {
            roots,
            root_name: name.to_owned(),
        }
    }

    /// The project of a file: the deepest manifest folder above it, else the root.
    fn of_file(&self, file: &str) -> String {
        let folder = ancestors(file)
            .filter(|folder| self.roots.contains(*folder))
            .max_by_key(|folder| folder.len())
            .unwrap_or("");
        if folder.is_empty() {
            self.root_name.clone()
        } else {
            folder.to_owned()
        }
    }

    /// Gives every node the `project` it belongs to, when the code base has more than one. A folder holding
    /// the files of several projects belongs to none.
    pub fn assign(&self, graph: &mut CodeGraph) {
        let of_node: HashMap<String, String> = graph
            .nodes
            .iter()
            .filter_map(|node| Some((node.id.clone(), self.of_file(&node.loc.as_ref()?.file))))
            .collect();
        let distinct: BTreeSet<&String> = of_node.values().collect();
        if distinct.len() < 2 {
            return;
        }

        let parents: HashMap<&str, &str> = graph
            .nodes
            .iter()
            .filter_map(|node| Some((node.id.as_str(), node.parent.as_deref()?)))
            .collect();
        let mut of_package: HashMap<&str, BTreeSet<&String>> = HashMap::new();
        for (id, project) in &of_node {
            let mut current = parents.get(id.as_str()).copied();
            while let Some(parent) = current {
                of_package.entry(parent).or_default().insert(project);
                current = parents.get(parent).copied();
            }
        }

        let projects: HashMap<String, String> = graph
            .nodes
            .iter()
            .filter_map(|node| {
                let project = match node.kind {
                    NodeKind::Package => match of_package.get(node.id.as_str()) {
                        Some(set) if set.len() == 1 => (*set.iter().next()?).clone(),
                        _ => return None,
                    },
                    _ => of_node.get(&node.id)?.clone(),
                };
                Some((node.id.clone(), project))
            })
            .collect();
        for node in &mut graph.nodes {
            if let Some(project) = projects.get(&node.id) {
                node.attrs
                    .insert(ATTRIBUTE.to_owned(), AttrValue::Text(project.clone()));
            }
        }
        drop_shared_folders(graph);
    }
}

/// Removes the folders holding several projects: the file tree above independent projects relates them to nothing, so
/// no `contains` link may join one project to another through it. Their projects become roots.
fn drop_shared_folders(graph: &mut CodeGraph) {
    let shared: HashSet<String> = graph
        .nodes
        .iter()
        .filter(|node| node.kind == NodeKind::Package && !node.attrs.contains_key(ATTRIBUTE))
        .map(|node| node.id.clone())
        .collect();
    if shared.is_empty() {
        return;
    }
    graph.nodes.retain(|node| !shared.contains(&node.id));
    for node in &mut graph.nodes {
        if node
            .parent
            .as_ref()
            .is_some_and(|parent| shared.contains(parent))
        {
            node.parent = None;
        }
    }
    graph
        .edges
        .retain(|edge| !shared.contains(&edge.source) && !shared.contains(&edge.target));
}

/// The folders above a file, nearest first, ending with the root (`""`): `a/b/c.rs` gives `a/b`, `a`, ``.
fn ancestors(file: &str) -> impl Iterator<Item = &str> {
    let mut rest = Some(file);
    std::iter::from_fn(move || {
        let current = rest?;
        let folder = current.rsplit_once('/').map_or("", |(folder, _)| folder);
        rest = if current.is_empty() {
            None
        } else {
            Some(folder)
        };
        (!current.is_empty()).then_some(folder)
    })
}

#[cfg(test)]
mod tests;
