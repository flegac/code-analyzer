//! The catalogues the viewer keeps on disk (placements, filters, styles): one yaml file each, a mapping with a
//! `name`. The server stores them and checks they are yaml; what they mean is the viewer's business.

use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use super::DocumentStore;
use crate::server::model::is_valid_name;

const MAX_BYTES: usize = 256 * 1024;

/// A file the catalogue starts with: its id and its yaml text.
pub type Seed = (&'static str, &'static str);

/// The placements (`layouts` folder) a fresh installation starts with: the readings of code (data oriented, hierarchy,
/// usage, data flow), each meant to be useful as it is.
pub const LAYOUT_SEEDS: &[Seed] = &[
    (
        "data-oriented",
        include_str!("../../../layouts/data-oriented.yaml"),
    ),
    ("hierarchy", include_str!("../../../layouts/hierarchy.yaml")),
    ("usage", include_str!("../../../layouts/usage.yaml")),
    ("dataflow", include_str!("../../../layouts/dataflow.yaml")),
];

/// The filters a fresh installation starts with: the same readings.
pub const FILTER_SEEDS: &[Seed] = &[
    (
        "data-oriented",
        include_str!("../../../filters/data-oriented.yaml"),
    ),
    ("hierarchy", include_str!("../../../filters/hierarchy.yaml")),
    ("usage", include_str!("../../../filters/usage.yaml")),
    ("dataflow", include_str!("../../../filters/dataflow.yaml")),
];

/// The styles a fresh installation starts with: the same readings.
pub const PROFILE_SEEDS: &[Seed] = &[
    (
        "data-oriented",
        include_str!("../../../styles/data-oriented.yaml"),
    ),
    ("hierarchy", include_str!("../../../styles/hierarchy.yaml")),
    ("usage", include_str!("../../../styles/usage.yaml")),
    ("dataflow", include_str!("../../../styles/dataflow.yaml")),
];

#[derive(Debug, PartialEq, Eq)]
pub enum YamlError {
    InvalidName(String),
    NotFound(String),
    /// Not yaml, or not the mapping with a `name` a layout must be.
    Invalid(String),
    Io(String),
}

impl fmt::Display for YamlError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidName(name) => write!(formatter, "{name:?} is not a valid name"),
            Self::NotFound(name) => write!(formatter, "unknown entry {name:?}"),
            Self::Invalid(message) | Self::Io(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for YamlError {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct YamlSummary {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// A folder of yaml files.
#[derive(Debug, Clone)]
pub struct YamlStore {
    dir: PathBuf,
}

impl YamlStore {
    /// Opens the folder; when it does not exist yet it is created with the files shipped with the program.
    pub fn open(dir: &Path, seeds: &[Seed]) -> io::Result<Self> {
        if !dir.exists() {
            fs::create_dir_all(dir)?;
            for (id, text) in seeds {
                fs::write(dir.join(format!("{id}.yaml")), text)?;
            }
        }
        Ok(Self {
            dir: dir.to_path_buf(),
        })
    }

    fn path(&self, id: &str) -> Result<PathBuf, YamlError> {
        if is_valid_name(id) {
            Ok(self.dir.join(format!("{id}.yaml")))
        } else {
            Err(YamlError::InvalidName(id.to_owned()))
        }
    }

    /// The yaml as a json document, which must be a mapping with a `name`.
    fn parse(text: &str) -> Result<Value, YamlError> {
        if text.len() > MAX_BYTES {
            return Err(YamlError::Invalid(format!(
                "an entry is limited to {} KiB",
                MAX_BYTES / 1024
            )));
        }
        let document: Value = serde_yaml_ng::from_str(text)
            .map_err(|error| YamlError::Invalid(format!("invalid yaml: {error}")))?;
        match document.get("name").and_then(Value::as_str) {
            Some(name) if !name.trim().is_empty() => Ok(document),
            _ => Err(YamlError::Invalid(
                "an entry is a mapping with a `name`".to_owned(),
            )),
        }
    }
}

impl DocumentStore for YamlStore {
    /// Every layout, by name.
    fn list(&self) -> Vec<YamlSummary> {
        let Ok(children) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        let mut layouts: Vec<YamlSummary> = children
            .filter_map(Result::ok)
            .map(|child| child.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == "yaml")
            })
            .filter_map(|path| {
                let id = path.file_stem()?.to_str()?.to_owned();
                let document = Self::parse(&fs::read_to_string(&path).ok()?).ok()?;
                Some(YamlSummary {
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

    fn read_text(&self, id: &str) -> Result<String, YamlError> {
        fs::read_to_string(self.path(id)?).map_err(|_| YamlError::NotFound(id.to_owned()))
    }

    fn read(&self, id: &str) -> Result<Value, YamlError> {
        Self::parse(&self.read_text(id)?)
    }

    /// Stores the yaml text as it is, comments included, after checking it is a layout.
    fn write_text(&self, id: &str, text: &str) -> Result<(), YamlError> {
        let path = self.path(id)?;
        Self::parse(text)?;
        fs::write(path, text).map_err(|error| YamlError::Io(error.to_string()))
    }

    /// Stores a layout given as a document (a comment-free yaml is written).
    fn write(&self, id: &str, document: &Value) -> Result<(), YamlError> {
        let text = serde_yaml_ng::to_string(document)
            .map_err(|error| YamlError::Invalid(error.to_string()))?;
        self.write_text(id, &text)
    }

    fn delete(&self, id: &str) -> Result<(), YamlError> {
        fs::remove_file(self.path(id)?).map_err(|_| YamlError::NotFound(id.to_owned()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_folder_starts_with_the_shipped_files() {
        for seeds in [LAYOUT_SEEDS, PROFILE_SEEDS] {
            let root = tempfile::tempdir().unwrap();
            let dir = root.path().join("catalogue");

            let store = YamlStore::open(&dir, seeds).unwrap();

            let ids: Vec<_> = store.list().into_iter().map(|entry| entry.id).collect();
            for (id, _) in seeds {
                assert!(ids.iter().any(|known| known == id), "{id} is missing");
            }
            assert_eq!(ids.len(), seeds.len());
        }
    }

    #[test]
    fn an_existing_folder_is_left_alone() {
        let root = tempfile::tempdir().unwrap();

        let store = YamlStore::open(root.path(), LAYOUT_SEEDS).unwrap();

        assert!(store.list().is_empty());
    }

    #[test]
    fn every_shipped_layout_is_a_valid_document() {
        for (id, text) in LAYOUT_SEEDS {
            let document = YamlStore::parse(text).unwrap_or_else(|error| panic!("{id}: {error}"));
            assert!(
                document.get("physics").is_some_and(Value::is_object),
                "{id} has no placement settings"
            );
        }
    }

    #[test]
    fn every_shipped_filter_is_a_valid_document() {
        for (id, text) in FILTER_SEEDS {
            let document = YamlStore::parse(text).unwrap_or_else(|error| panic!("{id}: {error}"));
            for kinds in ["nodeKinds", "edgeKinds"] {
                assert!(
                    document.get(kinds).is_some_and(Value::is_array),
                    "{id} has no {kinds}"
                );
            }
        }
    }

    #[test]
    fn every_shipped_profile_is_a_valid_document() {
        for (id, text) in PROFILE_SEEDS {
            let document = YamlStore::parse(text).unwrap_or_else(|error| panic!("{id}: {error}"));
            assert!(
                document.get("visual").is_some_and(Value::is_object),
                "{id} has no visual settings"
            );
        }
    }

    #[test]
    fn saves_reads_and_deletes() {
        let root = tempfile::tempdir().unwrap();
        let store = YamlStore::open(&root.path().join("layouts"), LAYOUT_SEEDS).unwrap();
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
        assert_eq!(store.read("mine"), Err(YamlError::NotFound("mine".into())));
    }

    #[test]
    fn keeps_the_comments_of_a_yaml_text() {
        let root = tempfile::tempdir().unwrap();
        let store = YamlStore::open(&root.path().join("layouts"), LAYOUT_SEEDS).unwrap();

        store.write_text("noted", "# why\nname: Noted\n").unwrap();

        assert_eq!(store.read_text("noted").unwrap(), "# why\nname: Noted\n");
    }

    #[test]
    fn refuses_what_is_not_a_layout() {
        let root = tempfile::tempdir().unwrap();
        let store = YamlStore::open(&root.path().join("layouts"), LAYOUT_SEEDS).unwrap();

        assert!(matches!(
            store.write_text("x", "name: [unclosed"),
            Err(YamlError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("x", "- just\n- a list\n"),
            Err(YamlError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("x", "description: no name\n"),
            Err(YamlError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("../escape", "name: x\n"),
            Err(YamlError::InvalidName(_))
        ));
        assert!(matches!(store.read("nope"), Err(YamlError::NotFound(_))));
    }
}
