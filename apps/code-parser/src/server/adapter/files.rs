//! The projects kept as files: one folder per project in the data directory, holding its graph, its config and the
//! description of where its code is.

use std::path::{Path, PathBuf};
use std::{fs, io};

use serde_json::{Map, Value};

use crate::graph::CodeGraph;
use crate::server::model::{CatalogEntry, ProjectError, ProjectSource, is_valid_name};
use crate::server::port::{Catalogue, ProjectFiles};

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

    fn record(&self, _entry: &CatalogEntry) -> Result<(), ProjectError> {
        // the entries are read from the folders themselves
        Ok(())
    }

    fn forget(&self, _name: &str) -> Result<(), ProjectError> {
        // the entries are read from the folders themselves: nothing else remembers a project
        Ok(())
    }
}

impl ProjectFiles for FileProjects {
    fn names(&self) -> Vec<String> {
        let Ok(children) = fs::read_dir(&self.data_dir) else {
            return Vec::new();
        };
        children
            .filter_map(Result::ok)
            .filter(|child| child.path().is_dir())
            .filter_map(|child| child.file_name().into_string().ok())
            .filter(|name| is_valid_name(name))
            .collect()
    }

    fn recorded_source(&self, name: &str) -> Option<ProjectSource> {
        self.folder(name).ok()?.source()
    }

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
        match fs::remove_dir_all(self.folder(name)?.path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => {
                Err(ProjectError::Storage(error.to_string()))
            }
            _ => Ok(()),
        }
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
        CatalogEntry::from_document(&id, &Self::read_json(&self.graph_file())?)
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
mod tests;
