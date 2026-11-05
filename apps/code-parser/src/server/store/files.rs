//! The projects kept as files: one folder per project in the data directory, holding its graph, its config and the
//! description of where its code is.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use super::{Catalogue, ProjectFiles};
use crate::graph::CodeGraph;
use crate::server::model::{
    CatalogEntry, GRAPH_SCHEMA, ProjectError, ProjectSource, is_valid_name,
};

/// The data directory, with one folder per project.
#[derive(Debug, Clone)]
pub struct FileProjects {
    data_dir: PathBuf,
}

impl FileProjects {
    pub fn new(data_dir: PathBuf) -> Self {
        Self { data_dir }
    }

    /// Folder of a project; the name cannot lead outside the data directory.
    fn folder(&self, name: &str) -> Result<ProjectFolder, ProjectError> {
        if is_valid_name(name) {
            Ok(ProjectFolder::new(self.data_dir.join(name)))
        } else {
            Err(ProjectError::InvalidName(name.to_owned()))
        }
    }

    /// The folder of a project that holds a graph.
    fn existing(&self, name: &str) -> Result<(ProjectFolder, CatalogEntry), ProjectError> {
        let folder = self.folder(name)?;
        match folder.describe() {
            Some(entry) => Ok((folder, entry)),
            None => Err(ProjectError::NotFound(name.to_owned())),
        }
    }
}

impl Catalogue for FileProjects {
    fn list(&self) -> Vec<CatalogEntry> {
        let Ok(children) = fs::read_dir(&self.data_dir) else {
            return Vec::new();
        };
        let mut entries: Vec<CatalogEntry> = children
            .filter_map(Result::ok)
            .map(|child| child.path())
            .filter(|path| path.is_dir())
            .filter_map(|path| ProjectFolder::new(path).describe())
            .collect();
        entries.sort_by(|a, b| {
            b.generated_at
                .cmp(&a.generated_at)
                .then_with(|| a.name.cmp(&b.name))
        });
        entries
    }

    fn entry(&self, name: &str) -> Result<CatalogEntry, ProjectError> {
        Ok(self.existing(name)?.1)
    }

    fn source(&self, name: &str) -> Result<Option<ProjectSource>, ProjectError> {
        Ok(self.folder(name)?.source())
    }

    fn save_source(&self, name: &str, source: &ProjectSource) -> Result<(), ProjectError> {
        self.folder(name)?
            .write_source(source)
            .map_err(|error| ProjectError::Storage(error.to_string()))
    }

    fn forget(&self, _name: &str) -> Result<(), ProjectError> {
        // the entries are read from the folders themselves: nothing else remembers a project
        Ok(())
    }
}

impl ProjectFiles for FileProjects {
    fn graph_document(&self, name: &str) -> Result<Vec<u8>, ProjectError> {
        let (folder, _) = self.existing(name)?;
        fs::read(folder.graph_file()).map_err(|_| ProjectError::NotFound(name.to_owned()))
    }

    fn save_graph(&self, name: &str, graph: &CodeGraph) -> Result<String, ProjectError> {
        self.folder(name)?;
        crate::write_project(&self.data_dir, name, graph)
            .map(|target| target.display().to_string())
            .map_err(|error| ProjectError::Storage(format!("{error:#}")))
    }

    fn config(&self, name: &str) -> Result<Map<String, Value>, ProjectError> {
        Ok(self.existing(name)?.0.config())
    }

    fn save_config(&self, name: &str, config: &Map<String, Value>) -> Result<(), ProjectError> {
        self.existing(name)?
            .0
            .write_config(config)
            .map_err(|error| ProjectError::Storage(error.to_string()))
    }

    fn document(&self, name: &str, relative: &str) -> Result<Vec<u8>, ProjectError> {
        let file = self
            .folder(name)?
            .json_file(relative)
            .ok_or_else(|| ProjectError::NotFound(relative.to_owned()))?;
        fs::read(file).map_err(|_| ProjectError::NotFound(relative.to_owned()))
    }

    fn delete(&self, name: &str) -> Result<(), ProjectError> {
        let (folder, _) = self.existing(name)?;
        fs::remove_dir_all(folder.path).map_err(|_| ProjectError::NotFound(name.to_owned()))
    }
}

/// The folder of one project, and what is read from and written to it.
struct ProjectFolder {
    path: PathBuf,
}

impl ProjectFolder {
    fn new(path: PathBuf) -> Self {
        Self { path }
    }

    fn read_json(path: &Path) -> Option<Value> {
        serde_json::from_slice(&fs::read(path).ok()?).ok()
    }

    fn config(&self) -> Map<String, Value> {
        match Self::read_json(&self.path.join("config.json")) {
            Some(Value::Object(config)) => config,
            _ => Map::new(),
        }
    }

    fn write_config(&self, config: &Map<String, Value>) -> std::io::Result<()> {
        let mut text = serde_json::to_string_pretty(config)?;
        text.push('\n');
        fs::write(self.path.join("config.json"), text)
    }

    /// The document a config key points to, always a plain `.json` file of the folder.
    fn config_file(&self, config: &Map<String, Value>, key: &str, default: &str) -> PathBuf {
        let stem = config
            .get(key)
            .and_then(Value::as_str)
            .and_then(|value| Path::new(value).file_name())
            .map_or_else(
                || default.to_owned(),
                |name| name.to_string_lossy().into_owned(),
            );
        self.path.join(format!("{stem}.json"))
    }

    fn graph_file(&self) -> PathBuf {
        self.config_file(&self.config(), "graph", "graph")
    }

    /// The catalogue entry of the folder, `None` when it holds no graph.
    fn describe(&self) -> Option<CatalogEntry> {
        let id = self.path.file_name()?.to_string_lossy().into_owned();
        let config = self.config();

        if let Some(Value::Object(graph)) =
            Self::read_json(&self.config_file(&config, "graph", "graph"))
            && graph.get("schema").and_then(Value::as_str) == Some(GRAPH_SCHEMA)
            && let (Some(Value::Array(nodes)), Some(Value::Array(edges))) =
                (graph.get("nodes"), graph.get("edges"))
        {
            let meta = graph.get("meta").and_then(Value::as_object);
            let text = |key: &str| {
                meta.and_then(|meta| meta.get(key))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            };
            let languages: Vec<String> = meta
                .and_then(|meta| meta.get("languages"))
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            return Some(CatalogEntry {
                name: text("name").unwrap_or_else(|| id.clone()),
                id,
                languages,
                nodes: nodes.len(),
                edges: edges.len(),
                generated_at: text("generatedAt"),
                revision: text("revision"),
                stale: meta
                    .and_then(|meta| meta.get("format"))
                    .and_then(Value::as_u64)
                    .unwrap_or(0)
                    < u64::from(crate::graph::FORMAT_REVISION),
                refreshing: false,
            });
        }

        None
    }

    /// `project.json`, else the root recorded in the graph by the parser.
    fn source(&self) -> Option<ProjectSource> {
        if let Some(source) = Self::read_json(&self.path.join("project.json"))
            .and_then(|value| serde_json::from_value::<ProjectSource>(value).ok())
        {
            return Some(source);
        }
        let graph = Self::read_json(&self.graph_file())?;
        let root = graph.get("meta")?.get("root")?.as_str()?.to_owned();
        Some(ProjectSource::of_folder(root))
    }

    fn write_source(&self, source: &ProjectSource) -> std::io::Result<()> {
        let mut text = serde_json::to_string_pretty(source)?;
        text.push('\n');
        fs::write(self.path.join("project.json"), text)
    }

    /// A `.json` file below the folder; anything else, or any way out of it, gives `None`.
    fn json_file(&self, relative: &str) -> Option<PathBuf> {
        let base = self.path.canonicalize().ok()?;
        let target = base.join(relative).canonicalize().ok()?;
        let is_json = target
            .extension()
            .is_some_and(|extension| extension == "json");
        (target.starts_with(&base) && is_json && target.is_file()).then_some(target)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_graph(data_dir: &Path, name: &str, generated_at: &str) {
        let directory = data_dir.join(name);
        fs::create_dir_all(&directory).unwrap();
        let graph = serde_json::json!({
            "schema": GRAPH_SCHEMA,
            "meta": { "name": name, "languages": ["rust"], "generatedAt": generated_at },
            "nodes": [{ "id": "x" }, { "id": "y" }, { "id": "z" }],
            "edges": [{ "source": "x", "target": "y", "kind": "calls" }],
        });
        fs::write(directory.join("graph.json"), graph.to_string()).unwrap();
    }

    #[test]
    fn lists_projects_newest_first() {
        let data = tempfile::tempdir().unwrap();
        write_graph(data.path(), "old", "2025-01-01T00:00:00Z");
        write_graph(data.path(), "new", "2026-01-01T00:00:00Z");
        fs::create_dir(data.path().join("empty")).unwrap();

        let entries = FileProjects::new(data.path().to_path_buf()).list();

        let ids: Vec<_> = entries.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(ids, ["new", "old"]);
        assert_eq!((entries[0].nodes, entries[0].edges), (3, 1));
        assert_eq!(entries[0].languages, ["rust"]);
    }

    #[test]
    fn serialises_in_camel_case() {
        let data = tempfile::tempdir().unwrap();
        write_graph(data.path(), "demo", "2026-01-01T00:00:00Z");

        let entry = FileProjects::new(data.path().to_path_buf())
            .entry("demo")
            .unwrap();
        let value = serde_json::to_value(entry).unwrap();

        assert_eq!(value["languages"][0], "rust");
        assert_eq!(value["generatedAt"], "2026-01-01T00:00:00Z");
    }

    #[test]
    fn config_roundtrip_and_delete() {
        let data = tempfile::tempdir().unwrap();
        write_graph(data.path(), "demo", "2026-01-01T00:00:00Z");
        let projects = FileProjects::new(data.path().to_path_buf());
        assert!(projects.config("demo").unwrap().is_empty());

        let mut config = Map::new();
        config.insert("title".into(), "Demo".into());
        projects.save_config("demo", &config).unwrap();
        assert_eq!(projects.config("demo").unwrap()["title"], "Demo");

        projects.delete("demo").unwrap();
        assert_eq!(
            projects.entry("demo"),
            Err(ProjectError::NotFound("demo".into()))
        );
    }

    #[test]
    fn a_name_cannot_lead_outside_the_data_directory() {
        let data = tempfile::tempdir().unwrap();
        let projects = FileProjects::new(data.path().to_path_buf());
        assert_eq!(
            projects.entry("../x"),
            Err(ProjectError::InvalidName("../x".into()))
        );
    }

    #[test]
    fn json_files_stay_inside_the_project() {
        let data = tempfile::tempdir().unwrap();
        write_graph(data.path(), "demo", "2026-01-01T00:00:00Z");
        fs::write(data.path().join("secret.json"), "{}").unwrap();
        fs::write(data.path().join("demo").join("notes.txt"), "").unwrap();
        let projects = FileProjects::new(data.path().to_path_buf());

        assert!(projects.document("demo", "graph.json").is_ok());
        assert!(projects.document("demo", "../secret.json").is_err());
        assert!(projects.document("demo", "notes.txt").is_err());
        assert!(projects.document("demo", "missing.json").is_err());
    }
}
