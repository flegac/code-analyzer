//! The catalogue of layouts: saved configurations of the view (relations, filters, look, placement),
//! one yaml file each. The server stores them and checks they are yaml; what they mean is the viewer's business.

use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use super::catalog::is_valid_name;

const MAX_BYTES: usize = 256 * 1024;

/// The layouts a fresh installation starts with, written to disk the first time the folder is missing.
const SEEDS: [(&str, &str); 10] = [
    (
        "data-oriented",
        include_str!("../../layouts/data-oriented.yaml"),
    ),
    (
        "data-clusters",
        include_str!("../../layouts/data-clusters.yaml"),
    ),
    ("usage", include_str!("../../layouts/usage.yaml")),
    ("hubs", include_str!("../../layouts/hubs.yaml")),
    ("problems", include_str!("../../layouts/problems.yaml")),
    ("structure", include_str!("../../layouts/structure.yaml")),
    (
        "architecture",
        include_str!("../../layouts/architecture.yaml"),
    ),
    ("call-graph", include_str!("../../layouts/call-graph.yaml")),
    (
        "object-model",
        include_str!("../../layouts/object-model.yaml"),
    ),
    ("coupling", include_str!("../../layouts/coupling.yaml")),
];

#[derive(Debug, PartialEq, Eq)]
pub enum LayoutError {
    InvalidName(String),
    NotFound(String),
    /// Not yaml, or not the mapping with a `name` a layout must be.
    Invalid(String),
    Io(String),
}

impl fmt::Display for LayoutError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidName(name) => write!(formatter, "{name:?} is not a valid layout name"),
            Self::NotFound(name) => write!(formatter, "unknown layout {name:?}"),
            Self::Invalid(message) | Self::Io(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for LayoutError {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LayoutSummary {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// A folder of layout files.
#[derive(Debug, Clone)]
pub struct LayoutStore {
    dir: PathBuf,
}

impl LayoutStore {
    /// Opens the folder; when it does not exist yet it is created with the layouts shipped with the program.
    pub fn open(dir: &Path) -> io::Result<Self> {
        if !dir.exists() {
            fs::create_dir_all(dir)?;
            for (id, text) in SEEDS {
                fs::write(dir.join(format!("{id}.yaml")), text)?;
            }
        }
        Ok(Self {
            dir: dir.to_path_buf(),
        })
    }

    /// Every layout, by name.
    pub fn list(&self) -> Vec<LayoutSummary> {
        let Ok(children) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        let mut layouts: Vec<LayoutSummary> = children
            .filter_map(Result::ok)
            .map(|child| child.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == "yaml")
            })
            .filter_map(|path| {
                let id = path.file_stem()?.to_str()?.to_owned();
                let document = parse(&fs::read_to_string(&path).ok()?).ok()?;
                Some(LayoutSummary {
                    name: document["name"].as_str()?.to_owned(),
                    description: document["description"].as_str().map(str::to_owned),
                    id,
                })
            })
            .collect();
        layouts.sort_by(|a, b| {
            a.name
                .to_lowercase()
                .cmp(&b.name.to_lowercase())
                .then_with(|| a.id.cmp(&b.id))
        });
        layouts
    }

    pub fn read_text(&self, id: &str) -> Result<String, LayoutError> {
        fs::read_to_string(self.path(id)?).map_err(|_| LayoutError::NotFound(id.to_owned()))
    }

    pub fn read(&self, id: &str) -> Result<Value, LayoutError> {
        parse(&self.read_text(id)?)
    }

    /// Stores the yaml text as it is, comments included, after checking it is a layout.
    pub fn write_text(&self, id: &str, text: &str) -> Result<(), LayoutError> {
        let path = self.path(id)?;
        parse(text)?;
        fs::write(path, text).map_err(|error| LayoutError::Io(error.to_string()))
    }

    /// Stores a layout given as a document (a comment-free yaml is written).
    pub fn write(&self, id: &str, document: &Value) -> Result<(), LayoutError> {
        let text = serde_yaml_ng::to_string(document)
            .map_err(|error| LayoutError::Invalid(error.to_string()))?;
        self.write_text(id, &text)
    }

    pub fn delete(&self, id: &str) -> Result<(), LayoutError> {
        fs::remove_file(self.path(id)?).map_err(|_| LayoutError::NotFound(id.to_owned()))
    }

    fn path(&self, id: &str) -> Result<PathBuf, LayoutError> {
        if is_valid_name(id) {
            Ok(self.dir.join(format!("{id}.yaml")))
        } else {
            Err(LayoutError::InvalidName(id.to_owned()))
        }
    }
}

/// The yaml as a json document, which must be a mapping with a `name`.
fn parse(text: &str) -> Result<Value, LayoutError> {
    if text.len() > MAX_BYTES {
        return Err(LayoutError::Invalid(format!(
            "a layout is limited to {} KiB",
            MAX_BYTES / 1024
        )));
    }
    let document: Value = serde_yaml_ng::from_str(text)
        .map_err(|error| LayoutError::Invalid(format!("invalid yaml: {error}")))?;
    match document.get("name").and_then(Value::as_str) {
        Some(name) if !name.trim().is_empty() => Ok(document),
        _ => Err(LayoutError::Invalid(
            "a layout is a mapping with a `name`".to_owned(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_folder_starts_with_the_shipped_layouts() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("layouts");

        let store = LayoutStore::open(&dir).unwrap();

        let ids: Vec<_> = store.list().into_iter().map(|layout| layout.id).collect();
        for (id, _) in SEEDS {
            assert!(ids.iter().any(|known| known == id), "{id} is missing");
        }
        assert_eq!(ids.len(), SEEDS.len());
    }

    #[test]
    fn an_existing_folder_is_left_alone() {
        let root = tempfile::tempdir().unwrap();

        let store = LayoutStore::open(root.path()).unwrap();

        assert!(store.list().is_empty());
    }

    #[test]
    fn every_shipped_layout_is_a_valid_document() {
        for (id, text) in SEEDS {
            let document = parse(text).unwrap_or_else(|error| panic!("{id}: {error}"));
            assert!(
                document.get("blocks").is_some_and(Value::is_array),
                "{id} has no blocks"
            );
        }
    }

    #[test]
    fn saves_reads_and_deletes() {
        let root = tempfile::tempdir().unwrap();
        let store = LayoutStore::open(&root.path().join("layouts")).unwrap();
        let document = serde_json::json!({ "name": "Mine", "description": "test", "physics": { "layout": "radial" } });

        store.write("mine", &document).unwrap();

        assert_eq!(store.read("mine").unwrap(), document);
        assert!(store.read_text("mine").unwrap().contains("layout: radial"));
        assert!(
            store
                .list()
                .iter()
                .any(|layout| layout.id == "mine" && layout.name == "Mine")
        );
        store.delete("mine").unwrap();
        assert_eq!(
            store.read("mine"),
            Err(LayoutError::NotFound("mine".into()))
        );
    }

    #[test]
    fn keeps_the_comments_of_a_yaml_text() {
        let root = tempfile::tempdir().unwrap();
        let store = LayoutStore::open(&root.path().join("layouts")).unwrap();

        store.write_text("noted", "# why\nname: Noted\n").unwrap();

        assert_eq!(store.read_text("noted").unwrap(), "# why\nname: Noted\n");
    }

    #[test]
    fn refuses_what_is_not_a_layout() {
        let root = tempfile::tempdir().unwrap();
        let store = LayoutStore::open(&root.path().join("layouts")).unwrap();

        assert!(matches!(
            store.write_text("x", "name: [unclosed"),
            Err(LayoutError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("x", "- just\n- a list\n"),
            Err(LayoutError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("x", "description: no name\n"),
            Err(LayoutError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("../escape", "name: x\n"),
            Err(LayoutError::InvalidName(_))
        ));
        assert!(matches!(store.read("nope"), Err(LayoutError::NotFound(_))));
    }
}
