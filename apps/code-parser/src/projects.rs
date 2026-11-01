//! Sub-projects of a code base: the folders holding a manifest (`Cargo.toml`, `package.json`...). A repository
//! with a Rust crate and a web app is two projects; each node of the graph then names the one it belongs to.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;

use crate::facts::FileFacts;
use crate::graph::{AttrValue, CodeGraph, NodeKind};

/// The files that make a folder a project of its own.
const MANIFESTS: [&str; 5] = [
    "Cargo.toml",
    "package.json",
    "pyproject.toml",
    "setup.py",
    "go.mod",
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
    }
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
mod tests {
    use std::fs;

    use super::*;
    use crate::graph::{Generator, Loc, Meta, Node, Origin};
    use crate::lang::Lang;

    fn file(path: &str) -> FileFacts {
        FileFacts::new(path.to_owned(), path.replace('/', "."), Lang::Rust, 1)
    }

    fn node(id: &str, kind: NodeKind, parent: Option<&str>, file: Option<&str>) -> Node {
        Node {
            id: id.to_owned(),
            kind,
            name: id.to_owned(),
            parent: parent.map(str::to_owned),
            origin: Origin::Internal,
            loc: file.map(|file| Loc {
                file: file.to_owned(),
                line: 1,
                end_line: 1,
            }),
            attrs: Default::default(),
        }
    }

    fn graph(nodes: Vec<Node>) -> CodeGraph {
        CodeGraph {
            schema: crate::graph::SCHEMA.to_owned(),
            meta: Meta {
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
            nodes,
            edges: Vec::new(),
            views: Vec::new(),
        }
    }

    fn repository() -> (tempfile::TempDir, Vec<FileFacts>) {
        let root = tempfile::tempdir().unwrap();
        for manifest in ["apps/parser/Cargo.toml", "apps/viz/package.json"] {
            let path = root.path().join(manifest);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "").unwrap();
        }
        let files = vec![
            file("apps/parser/src/lib.rs"),
            file("apps/viz/src/main.ts"),
            file("scripts/tool.py"),
        ];
        (root, files)
    }

    fn project_of(graph: &CodeGraph, id: &str) -> Option<String> {
        let node = graph.nodes.iter().find(|node| node.id == id)?;
        match node.attrs.get(ATTRIBUTE)? {
            AttrValue::Text(text) => Some(text.clone()),
            _ => None,
        }
    }

    #[test]
    fn a_file_belongs_to_the_deepest_manifest_folder_above_it() {
        let (root, files) = repository();
        let projects = Projects::detect(root.path(), "repo", &files);

        assert_eq!(projects.of_file("apps/parser/src/lib.rs"), "apps/parser");
        assert_eq!(projects.of_file("apps/viz/src/main.ts"), "apps/viz");
        assert_eq!(projects.of_file("scripts/tool.py"), "repo");
    }

    #[test]
    fn nodes_get_their_project_and_shared_folders_none() {
        let (root, files) = repository();
        let projects = Projects::detect(root.path(), "repo", &files);
        let mut graph = graph(vec![
            node("apps", NodeKind::Package, None, None),
            node("apps.parser", NodeKind::Package, Some("apps"), None),
            node("apps.viz", NodeKind::Package, Some("apps"), None),
            node(
                "apps.parser.lib",
                NodeKind::Module,
                Some("apps.parser"),
                Some("apps/parser/src/lib.rs"),
            ),
            node(
                "apps.parser.lib::run",
                NodeKind::Function,
                Some("apps.parser.lib"),
                Some("apps/parser/src/lib.rs"),
            ),
            node(
                "apps.viz.main",
                NodeKind::Module,
                Some("apps.viz"),
                Some("apps/viz/src/main.ts"),
            ),
            node("numpy", NodeKind::Symbol, None, None),
        ]);

        projects.assign(&mut graph);

        assert_eq!(
            project_of(&graph, "apps.parser.lib::run").as_deref(),
            Some("apps/parser")
        );
        assert_eq!(
            project_of(&graph, "apps.parser").as_deref(),
            Some("apps/parser")
        );
        assert_eq!(project_of(&graph, "apps.viz").as_deref(), Some("apps/viz"));
        assert_eq!(project_of(&graph, "apps"), None);
        assert_eq!(project_of(&graph, "numpy"), None);
    }

    #[test]
    fn a_single_project_is_left_unmarked() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("Cargo.toml"), "").unwrap();
        let files = vec![file("src/lib.rs"), file("src/main.rs")];
        let projects = Projects::detect(root.path(), "repo", &files);
        let mut graph = graph(vec![node(
            "src.lib",
            NodeKind::Module,
            None,
            Some("src/lib.rs"),
        )]);

        projects.assign(&mut graph);

        assert_eq!(project_of(&graph, "src.lib"), None);
    }

    #[test]
    fn ancestors_end_with_the_root() {
        assert_eq!(
            ancestors("a/b/c.rs").collect::<Vec<_>>(),
            vec!["a/b", "a", ""]
        );
        assert_eq!(ancestors("c.rs").collect::<Vec<_>>(), vec![""]);
    }
}
