//! The catalogues the viewer keeps on disk (placements, filters, styles): one yaml file each, a mapping with a
//! `name`. The server stores them and checks they are yaml; what they mean is the viewer's business.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::server::model::{DocumentError, DocumentSummary, is_valid_name};
use crate::server::port::DocumentStore;

const MAX_BYTES: usize = 256 * 1024;

/// The revision of the shipped files, kept in the folder: bumped when they change, so that a folder made by an older
/// program takes the new ones. Raise it with any change to the layouts, filters or styles shipped.
pub const SEED_REVISION: u32 = 41;

/// The file of a folder telling the revision of the shipped files it holds.
const REVISION_FILE: &str = ".seeds";

/// Shipped files that no longer exist: removed from a folder of an older revision, which would otherwise keep them.
const RETIRED_SEEDS: &[&str] = &[
    "cluster-api",
    "hierarchy",
    "data-regroup",
    "dead-code",
    "field-affinity",
    "data-flow",
    "api-gateway",
];

/// A file the catalogue starts with: its id and its yaml text.
pub type Seed = (&'static str, &'static str);

/// The placements (`layouts` folder) a fresh installation starts with: the readings of code (architecture, interfaces, and the data model, declared or data oriented) and of a database's data model (as it is, or as a Data Vault), each meant to be useful as it is.
pub const LAYOUT_SEEDS: &[Seed] = &[
    (
        "data-oriented",
        include_str!("../../../layouts/data-oriented.yaml"),
    ),
    ("structure", include_str!("../../../layouts/structure.yaml")),
    (
        "structure-3d",
        include_str!("../../../layouts/structure-3d.yaml"),
    ),
    (
        "interfaces",
        include_str!("../../../layouts/interfaces.yaml"),
    ),
    (
        "data-model",
        include_str!("../../../layouts/data-model.yaml"),
    ),
    (
        "data-vault",
        include_str!("../../../layouts/data-vault.yaml"),
    ),
    (
        "data-model-code",
        include_str!("../../../layouts/data-model-code.yaml"),
    ),
];

/// The filters a fresh installation starts with: the same readings.
pub const FILTER_SEEDS: &[Seed] = &[
    (
        "data-oriented",
        include_str!("../../../filters/data-oriented.yaml"),
    ),
    ("structure", include_str!("../../../filters/structure.yaml")),
    (
        "structure-3d",
        include_str!("../../../filters/structure-3d.yaml"),
    ),
    (
        "data-model",
        include_str!("../../../filters/data-model.yaml"),
    ),
    (
        "data-model-code",
        include_str!("../../../filters/data-model-code.yaml"),
    ),
];

/// The styles a fresh installation starts with: the same readings.
pub const PROFILE_SEEDS: &[Seed] = &[
    (
        "data-oriented",
        include_str!("../../../styles/data-oriented.yaml"),
    ),
    ("structure", include_str!("../../../styles/structure.yaml")),
    (
        "structure-3d",
        include_str!("../../../styles/structure-3d.yaml"),
    ),
    (
        "data-model",
        include_str!("../../../styles/data-model.yaml"),
    ),
    (
        "data-model-code",
        include_str!("../../../styles/data-model-code.yaml"),
    ),
];

/// A folder of yaml files.
#[derive(Debug, Clone)]
pub struct YamlStore {
    dir: PathBuf,
}

impl YamlStore {
    /// Opens the folder; when it does not exist yet, or holds the files of an older revision, the files shipped with the
    /// program are written. A shipped file the folder changed is kept beside it as `<id>.yaml.bak`.
    pub fn open(dir: &Path, seeds: &[Seed]) -> io::Result<Self> {
        let revision = dir.join(REVISION_FILE);
        let known = fs::read_to_string(&revision)
            .ok()
            .and_then(|text| text.trim().parse::<u32>().ok());
        if !dir.exists() || known != Some(SEED_REVISION) {
            fs::create_dir_all(dir)?;
            for id in RETIRED_SEEDS {
                let _ = fs::remove_file(dir.join(format!("{id}.yaml")));
            }
            for (id, text) in seeds {
                let path = dir.join(format!("{id}.yaml"));
                if fs::read_to_string(&path).is_ok_and(|current| current != *text) {
                    fs::rename(&path, dir.join(format!("{id}.yaml.bak")))?;
                }
                fs::write(path, text)?;
            }
            fs::write(revision, SEED_REVISION.to_string())?;
        }
        Ok(Self {
            dir: dir.to_path_buf(),
        })
    }

    fn path(&self, id: &str) -> Result<PathBuf, DocumentError> {
        if is_valid_name(id) {
            Ok(self.dir.join(format!("{id}.yaml")))
        } else {
            Err(DocumentError::InvalidName(id.to_owned()))
        }
    }

    /// The yaml as a json document, which must be a mapping with a `name`.
    fn parse(text: &str) -> Result<Value, DocumentError> {
        if text.len() > MAX_BYTES {
            return Err(DocumentError::Invalid(format!(
                "an entry is limited to {} KiB",
                MAX_BYTES / 1024
            )));
        }
        let document: Value = serde_yaml_ng::from_str(text)
            .map_err(|error| DocumentError::Invalid(format!("invalid yaml: {error}")))?;
        match document.get("name").and_then(Value::as_str) {
            Some(name) if !name.trim().is_empty() => Ok(document),
            _ => Err(DocumentError::Invalid(
                "an entry is a mapping with a `name`".to_owned(),
            )),
        }
    }
}

impl DocumentStore for YamlStore {
    /// Every layout, by name.
    fn list(&self) -> Vec<DocumentSummary> {
        let Ok(children) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        let mut layouts: Vec<DocumentSummary> = children
            .filter_map(Result::ok)
            .map(|child| child.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == "yaml")
            })
            .filter_map(|path| {
                let id = path.file_stem()?.to_str()?.to_owned();
                let document = Self::parse(&fs::read_to_string(&path).ok()?).ok()?;
                Some(DocumentSummary {
                    name: document["name"].as_str()?.to_owned(),
                    description: document["description"].as_str().map(str::to_owned),
                    domain: document["domain"].as_str().map(str::to_owned),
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

    fn read_text(&self, id: &str) -> Result<String, DocumentError> {
        fs::read_to_string(self.path(id)?).map_err(|_| DocumentError::NotFound(id.to_owned()))
    }

    fn read(&self, id: &str) -> Result<Value, DocumentError> {
        Self::parse(&self.read_text(id)?)
    }

    /// Stores the yaml text as it is, comments included, after checking it is a layout.
    fn write_text(&self, id: &str, text: &str) -> Result<(), DocumentError> {
        let path = self.path(id)?;
        Self::parse(text)?;
        fs::write(path, text).map_err(|error| DocumentError::Io(error.to_string()))
    }

    /// Stores a layout given as a document (a comment-free yaml is written).
    fn write(&self, id: &str, document: &Value) -> Result<(), DocumentError> {
        let text = serde_yaml_ng::to_string(document)
            .map_err(|error| DocumentError::Invalid(error.to_string()))?;
        self.write_text(id, &text)
    }

    fn delete(&self, id: &str) -> Result<(), DocumentError> {
        fs::remove_file(self.path(id)?).map_err(|_| DocumentError::NotFound(id.to_owned()))
    }
}

#[cfg(test)]
mod tests;
