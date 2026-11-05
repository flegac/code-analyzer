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
pub const SEED_REVISION: u32 = 2;

/// The file of a folder telling the revision of the shipped files it holds.
const REVISION_FILE: &str = ".seeds";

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
        let known = fs::read_to_string(&revision).ok().and_then(|text| text.trim().parse::<u32>().ok());
        if !dir.exists() || known != Some(SEED_REVISION) {
            fs::create_dir_all(dir)?;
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
    fn a_folder_of_the_current_revision_is_left_alone() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join(REVISION_FILE), SEED_REVISION.to_string()).unwrap();

        let store = YamlStore::open(root.path(), LAYOUT_SEEDS).unwrap();

        assert!(store.list().is_empty());
    }

    #[test]
    fn a_folder_of_an_older_revision_takes_the_new_files_and_keeps_what_it_changed() {
        let root = tempfile::tempdir().unwrap();
        let (id, text) = LAYOUT_SEEDS[0];
        fs::write(root.path().join(format!("{id}.yaml")), "name: mine\nphysics: {}\n").unwrap();
        fs::write(root.path().join("custom.yaml"), "name: custom\n").unwrap();

        let store = YamlStore::open(root.path(), LAYOUT_SEEDS).unwrap();

        assert_eq!(store.read_text(id).unwrap(), text);
        assert_eq!(fs::read_to_string(root.path().join(format!("{id}.yaml.bak"))).unwrap(), "name: mine\nphysics: {}\n");
        assert!(store.read_text("custom").is_ok());
        assert_eq!(store.list().len(), LAYOUT_SEEDS.len() + 1);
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
        assert_eq!(
            store.read("mine"),
            Err(DocumentError::NotFound("mine".into()))
        );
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
            Err(DocumentError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("x", "- just\n- a list\n"),
            Err(DocumentError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("x", "description: no name\n"),
            Err(DocumentError::Invalid(_))
        ));
        assert!(matches!(
            store.write_text("../escape", "name: x\n"),
            Err(DocumentError::InvalidName(_))
        ));
        assert!(matches!(
            store.read("nope"),
            Err(DocumentError::NotFound(_))
        ));
    }
}
