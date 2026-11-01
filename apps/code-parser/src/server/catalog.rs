//! The catalogue: one entry per folder of the data directory that holds a graph.

use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub const GRAPH_SCHEMA: &str = crate::graph::SCHEMA;
const MAX_NAME_LEN: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    pub id: String,
    pub name: String,
    pub languages: Vec<String>,
    pub nodes: usize,
    pub edges: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    /// The graph was made by an older parser: it is parsed again before it is served.
    pub stale: bool,
    /// Being parsed again right now.
    pub refreshing: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum CatalogError {
    InvalidName(String),
    NotFound(String),
}

impl fmt::Display for CatalogError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidName(name) => write!(formatter, "{name:?} is not a valid project name"),
            Self::NotFound(name) => write!(formatter, "unknown project {name:?}"),
        }
    }
}

impl std::error::Error for CatalogError {}

/// Project names are folder names: no separator, no leading dot.
pub fn is_valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    name.len() <= MAX_NAME_LEN
        && chars
            .next()
            .is_some_and(|first| first.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// Folder of a project; the name cannot lead outside the data directory.
pub fn project_directory(data_dir: &Path, name: &str) -> Result<PathBuf, CatalogError> {
    if is_valid_name(name) {
        Ok(data_dir.join(name))
    } else {
        Err(CatalogError::InvalidName(name.to_owned()))
    }
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

pub fn read_config(directory: &Path) -> Map<String, Value> {
    match read_json(&directory.join("config.json")) {
        Some(Value::Object(config)) => config,
        _ => Map::new(),
    }
}

pub fn write_config(directory: &Path, config: &Map<String, Value>) -> std::io::Result<()> {
    let mut text = serde_json::to_string_pretty(config)?;
    text.push('\n');
    fs::write(directory.join("config.json"), text)
}

/// The document a config key points to, always a plain `.json` file of the project folder.
fn config_file(directory: &Path, config: &Map<String, Value>, key: &str, default: &str) -> PathBuf {
    let stem = config
        .get(key)
        .and_then(Value::as_str)
        .and_then(|value| Path::new(value).file_name())
        .map_or_else(
            || default.to_owned(),
            |name| name.to_string_lossy().into_owned(),
        );
    directory.join(format!("{stem}.json"))
}

pub fn graph_file(directory: &Path) -> PathBuf {
    config_file(directory, &read_config(directory), "graph", "graph")
}

/// The catalogue entry of a folder, `None` when it holds no graph.
pub fn describe(directory: &Path) -> Option<CatalogEntry> {
    let id = directory.file_name()?.to_string_lossy().into_owned();
    let config = read_config(directory);

    if let Some(Value::Object(graph)) =
        read_json(&config_file(directory, &config, "graph", "graph"))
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

/// Where the code of a project lives and how it is parsed: what a live session needs to open it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectSource {
    pub root: String,
    #[serde(default)]
    pub langs: Vec<String>,
    #[serde(default)]
    pub exclude: Vec<String>,
    #[serde(default = "enabled")]
    pub gitignore: bool,
}

fn enabled() -> bool {
    true
}

/// `project.json`, else the root recorded in the graph by the parser.
pub fn read_source(directory: &Path) -> Option<ProjectSource> {
    if let Some(source) = read_json(&directory.join("project.json"))
        .and_then(|value| serde_json::from_value::<ProjectSource>(value).ok())
    {
        return Some(source);
    }
    let graph = read_json(&graph_file(directory))?;
    let root = graph.get("meta")?.get("root")?.as_str()?.to_owned();
    Some(ProjectSource {
        root,
        langs: Vec::new(),
        exclude: Vec::new(),
        gitignore: true,
    })
}

pub fn write_source(directory: &Path, source: &ProjectSource) -> std::io::Result<()> {
    let mut text = serde_json::to_string_pretty(source)?;
    text.push('\n');
    fs::write(directory.join("project.json"), text)
}

/// Every project, the most recently generated first.
pub fn list_projects(data_dir: &Path) -> Vec<CatalogEntry> {
    let Ok(children) = fs::read_dir(data_dir) else {
        return Vec::new();
    };
    let mut entries: Vec<CatalogEntry> = children
        .filter_map(Result::ok)
        .map(|child| child.path())
        .filter(|path| path.is_dir())
        .filter_map(|path| describe(&path))
        .collect();
    entries.sort_by(|a, b| {
        b.generated_at
            .cmp(&a.generated_at)
            .then_with(|| a.name.cmp(&b.name))
    });
    entries
}

pub fn get_project(data_dir: &Path, name: &str) -> Result<(PathBuf, CatalogEntry), CatalogError> {
    let directory = project_directory(data_dir, name)?;
    match describe(&directory) {
        Some(entry) => Ok((directory, entry)),
        None => Err(CatalogError::NotFound(name.to_owned())),
    }
}

pub fn delete_project(data_dir: &Path, name: &str) -> Result<(), CatalogError> {
    let (directory, _) = get_project(data_dir, name)?;
    fs::remove_dir_all(directory).map_err(|_| CatalogError::NotFound(name.to_owned()))
}

/// A `.json` file below `root`; anything else, or any way out of `root`, gives `None`.
pub fn json_file_within(root: &Path, relative: &str) -> Option<PathBuf> {
    let base = root.canonicalize().ok()?;
    let target = base.join(relative).canonicalize().ok()?;
    let is_json = target
        .extension()
        .is_some_and(|extension| extension == "json");
    (target.starts_with(&base) && is_json && target.is_file()).then_some(target)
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
    fn names_are_plain_folder_names() {
        for valid in ["demo", "a.b_c-d", "7zip"] {
            assert!(is_valid_name(valid), "{valid}");
        }
        let too_long = "x".repeat(65);
        for invalid in ["", ".hidden", "../x", "a/b", "a b", too_long.as_str()] {
            assert!(!is_valid_name(invalid), "{invalid}");
        }
    }

    #[test]
    fn lists_projects_newest_first() {
        let data = tempfile::tempdir().unwrap();
        write_graph(data.path(), "old", "2025-01-01T00:00:00Z");
        write_graph(data.path(), "new", "2026-01-01T00:00:00Z");
        fs::create_dir(data.path().join("empty")).unwrap();

        let entries = list_projects(data.path());

        let ids: Vec<_> = entries.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(ids, ["new", "old"]);
        assert_eq!((entries[0].nodes, entries[0].edges), (3, 1));
        assert_eq!(entries[0].languages, ["rust"]);
    }

    #[test]
    fn serialises_in_camel_case() {
        let data = tempfile::tempdir().unwrap();
        write_graph(data.path(), "demo", "2026-01-01T00:00:00Z");

        let value = serde_json::to_value(describe(&data.path().join("demo")).unwrap()).unwrap();

        assert_eq!(value["languages"][0], "rust");
        assert_eq!(value["generatedAt"], "2026-01-01T00:00:00Z");
    }

    #[test]
    fn config_roundtrip_and_delete() {
        let data = tempfile::tempdir().unwrap();
        write_graph(data.path(), "demo", "2026-01-01T00:00:00Z");
        let (directory, _) = get_project(data.path(), "demo").unwrap();
        assert!(read_config(&directory).is_empty());

        let mut config = Map::new();
        config.insert("title".into(), "Demo".into());
        write_config(&directory, &config).unwrap();
        assert_eq!(read_config(&directory)["title"], "Demo");

        delete_project(data.path(), "demo").unwrap();
        assert_eq!(
            get_project(data.path(), "demo"),
            Err(CatalogError::NotFound("demo".into()))
        );
    }

    #[test]
    fn json_files_stay_inside_the_root() {
        let data = tempfile::tempdir().unwrap();
        let root = data.path().join("projects");
        write_graph(&root, "demo", "2026-01-01T00:00:00Z");
        fs::write(data.path().join("secret.json"), "{}").unwrap();
        fs::write(root.join("demo").join("notes.txt"), "").unwrap();

        assert!(json_file_within(&root, "demo/graph.json").is_some());
        assert!(json_file_within(&root, "../secret.json").is_none());
        assert!(json_file_within(&root, "demo/notes.txt").is_none());
        assert!(json_file_within(&root, "demo/missing.json").is_none());
    }
}
