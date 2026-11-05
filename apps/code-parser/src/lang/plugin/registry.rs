//! The set of languages the parser knows: the embedded defaults, then the plugins added at run time.

use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex, RwLock};

use include_dir::{Dir, include_dir};
use serde::Serialize;

use super::manifest::Lsp;
use super::{Assets, Plugin};
use crate::lang::Lang;

static EMBEDDED: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/plugins");

/// The default languages, in the order of their `Lang` constants.
pub(crate) const DEFAULT_IDS: [&str; 8] = [
    "python",
    "typescript",
    "rust",
    "java",
    "cpp",
    "glsl",
    "slang",
    "sql",
];

#[derive(Debug)]
pub enum PluginError {
    Invalid(String),
    NotFound(String),
    Conflict(String),
}

impl std::fmt::Display for PluginError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid(reason) | Self::Conflict(reason) => f.write_str(reason),
            Self::NotFound(id) => write!(f, "no plugin {id:?}"),
        }
    }
}

impl std::error::Error for PluginError {}

/// Interned names live as long as the process: a plugin id is a few bytes and ids are few.
pub(super) fn intern(name: &str) -> &'static str {
    static NAMES: LazyLock<Mutex<HashSet<&'static str>>> = LazyLock::new(Mutex::default);
    let mut names = NAMES
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(known) = names.get(name) {
        return known;
    }
    let leaked: &'static str = Box::leak(name.to_owned().into_boxed_str());
    names.insert(leaked);
    leaked
}

struct Slot {
    plugin: Arc<Plugin>,
    /// Removed plugins stay behind (files already read keep their language) but no longer match any file.
    enabled: bool,
}

type Slots = Arc<Vec<Slot>>;

pub(super) fn embedded_assets(id: &str) -> Assets {
    let mut assets = Assets::new();
    if let Some(folder) = EMBEDDED.get_dir(id) {
        collect(folder, folder.path(), &mut assets);
    }
    assets
}

fn collect(folder: &Dir<'_>, base: &Path, assets: &mut Assets) {
    for file in folder.files() {
        if let Some(relative) = file.path().strip_prefix(base).ok().and_then(Path::to_str) {
            assets.insert(relative.replace('\\', "/"), file.contents().to_vec());
        }
    }
    for child in folder.dirs() {
        collect(child, base, assets);
    }
}

static SLOTS: LazyLock<RwLock<Slots>> = LazyLock::new(|| {
    let slots = DEFAULT_IDS
        .iter()
        .map(|id| Slot {
            plugin: Arc::new(
                Plugin::build(embedded_assets(id), true)
                    .unwrap_or_else(|error| panic!("embedded plugin {id}: {error}")),
            ),
            enabled: true,
        })
        .collect();
    RwLock::new(Arc::new(slots))
});

fn slots() -> Slots {
    SLOTS
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

/// What a client sees of a plugin.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub aliases: Vec<String>,
    pub extensions: Vec<String>,
    pub file_names: Vec<String>,
    pub lsp: Option<Lsp>,
    /// Shipped with the parser and not replaced since.
    pub builtin: bool,
    pub enabled: bool,
}

/// The languages: lookups and changes. A [`Lang`] is a position in the set; replacing a plugin keeps its position.
pub struct Registry;

impl Registry {
    pub(crate) fn plugin(lang: Lang) -> Arc<Plugin> {
        let slots = slots();
        let slot = slots.get(usize::from(lang.0)).unwrap_or(&slots[0]);
        slot.plugin.clone()
    }

    /// Every language currently accepting files.
    pub fn langs() -> Vec<Lang> {
        slots()
            .iter()
            .enumerate()
            .filter(|(_, slot)| slot.enabled)
            .map(|(index, _)| Lang(index as u16))
            .collect()
    }

    /// A language by id or alias, case-insensitive.
    pub fn find(name: &str) -> Option<Lang> {
        let wanted = name.to_ascii_lowercase();
        slots().iter().enumerate().find_map(|(index, slot)| {
            let manifest = &slot.plugin.manifest;
            (slot.enabled
                && (manifest.id == wanted
                    || manifest
                        .aliases
                        .iter()
                        .any(|alias| alias.to_ascii_lowercase() == wanted)))
            .then_some(Lang(index as u16))
        })
    }

    /// The language owning a file, from its name.
    pub fn of_file(path: &Path) -> Option<Lang> {
        let file_name = path.file_name()?.to_str()?;
        slots().iter().enumerate().find_map(|(index, slot)| {
            (slot.enabled && slot.plugin.accepts(file_name)).then_some(Lang(index as u16))
        })
    }

    pub fn list() -> Vec<PluginInfo> {
        slots()
            .iter()
            .map(|slot| info(&slot.plugin, slot.enabled))
            .collect()
    }

    pub fn info(id: &str) -> Option<PluginInfo> {
        slots()
            .iter()
            .find(|slot| slot.plugin.manifest.id == id)
            .map(|slot| info(&slot.plugin, slot.enabled))
    }

    /// The manifest of a plugin, as it is loaded.
    pub fn manifest(id: &str) -> Option<super::manifest::Manifest> {
        slots()
            .iter()
            .find(|slot| slot.plugin.manifest.id == id)
            .map(|slot| slot.plugin.manifest.clone())
    }

    /// The files of a plugin, as an archive would hold them.
    pub fn assets(id: &str) -> Option<Assets> {
        slots()
            .iter()
            .find(|slot| slot.plugin.manifest.id == id)
            .map(|slot| slot.plugin.assets().clone())
    }

    /// Adds a plugin, or replaces the one with the same id. Files already parsed keep the plugin they were read with.
    pub fn install(assets: Assets) -> Result<PluginInfo, PluginError> {
        let plugin = Plugin::build(assets, false).map_err(PluginError::Invalid)?;
        let id = plugin.manifest.id.clone();
        let mut guard = SLOTS
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut next: Vec<Slot> = guard
            .iter()
            .map(|slot| Slot {
                plugin: slot.plugin.clone(),
                enabled: slot.enabled,
            })
            .collect();
        for slot in next.iter().filter(|slot| slot.enabled) {
            if slot.plugin.manifest.id != id {
                claims(&slot.plugin, &plugin)?;
            }
        }
        let info = info(&plugin, true);
        let plugin = Arc::new(plugin);
        match next.iter_mut().find(|slot| slot.plugin.manifest.id == id) {
            Some(slot) => {
                slot.plugin = plugin;
                slot.enabled = true;
            }
            None => next.push(Slot {
                plugin,
                enabled: true,
            }),
        }
        *guard = Arc::new(next);
        Ok(info)
    }

    /// Removes an added plugin; for a default language, drops what replaced it and restores the embedded one.
    pub fn remove(id: &str) -> Result<PluginInfo, PluginError> {
        let mut guard = SLOTS
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let position = guard
            .iter()
            .position(|slot| slot.plugin.manifest.id == id)
            .ok_or_else(|| PluginError::NotFound(id.to_owned()))?;
        let mut next: Vec<Slot> = guard
            .iter()
            .map(|slot| Slot {
                plugin: slot.plugin.clone(),
                enabled: slot.enabled,
            })
            .collect();
        if DEFAULT_IDS.contains(&id) {
            if next[position].plugin.builtin && next[position].enabled {
                return Err(PluginError::Conflict(format!(
                    "{id} is a default language and has not been replaced: nothing to remove"
                )));
            }
            let restored =
                Plugin::build(embedded_assets(id), true).map_err(PluginError::Invalid)?;
            next[position] = Slot {
                plugin: Arc::new(restored),
                enabled: true,
            };
        } else {
            next[position].enabled = false;
        }
        let info = info(&next[position].plugin, next[position].enabled);
        *guard = Arc::new(next);
        Ok(info)
    }
}

/// Two languages may not claim the same file.
fn claims(existing: &Plugin, added: &Plugin) -> Result<(), PluginError> {
    let owned = |plugin: &Plugin| -> BTreeMap<String, ()> {
        let files = &plugin.manifest.files;
        files
            .extensions
            .iter()
            .map(|extension| format!(".{extension}"))
            .chain(files.names.iter().cloned())
            .map(|key| (key, ()))
            .collect()
    };
    let taken = owned(existing);
    for key in owned(added).keys() {
        if taken.contains_key(key) {
            return Err(PluginError::Conflict(format!(
                "{key} is already handled by the {:?} plugin",
                existing.manifest.id
            )));
        }
    }
    for name in std::iter::once(&added.manifest.id).chain(&added.manifest.aliases) {
        let clash = std::iter::once(&existing.manifest.id)
            .chain(&existing.manifest.aliases)
            .any(|other| other.eq_ignore_ascii_case(name));
        if clash {
            return Err(PluginError::Conflict(format!(
                "the name {name:?} is already used by the {:?} plugin",
                existing.manifest.id
            )));
        }
    }
    Ok(())
}

fn info(plugin: &Plugin, enabled: bool) -> PluginInfo {
    let manifest = &plugin.manifest;
    PluginInfo {
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        description: manifest.description.clone(),
        aliases: manifest.aliases.clone(),
        extensions: manifest.files.extensions.clone(),
        file_names: manifest.files.names.clone(),
        lsp: manifest.lsp.clone(),
        builtin: plugin.builtin,
        enabled,
    }
}
