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

/// The position of a default language, from its id.
pub(crate) fn default_position(id: &str) -> Option<u16> {
    DEFAULT_IDS
        .iter()
        .position(|default| *default == id)
        .map(|position| position as u16)
}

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
    /// The one space that sees this plugin; `None` for the languages everyone shares.
    owner: Option<Arc<str>>,
}

impl Slot {
    fn copy(&self) -> Self {
        Self {
            plugin: self.plugin.clone(),
            enabled: self.enabled,
            owner: self.owner.clone(),
        }
    }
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
            owner: None,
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

/// The plugins a space sees, in order: the shared ones, except where the space has its own of the same id.
fn visible<'s>(slots: &'s [Slot], scope: Scope<'_>) -> impl Iterator<Item = (usize, &'s Slot)> {
    let own: HashSet<&str> = slots
        .iter()
        .filter(|slot| slot.enabled && scope.is_some() && slot.owner.as_deref() == scope)
        .map(|slot| slot.plugin.manifest.id.as_str())
        .collect();
    slots.iter().enumerate().filter(move |(_, slot)| {
        let shadowed = own.contains(slot.plugin.manifest.id.as_str());
        match slot.owner.as_deref() {
            // a removed private plugin leaves no trace; a removed shared one is still listed, disabled
            Some(owner) => Some(owner) == scope && slot.enabled,
            None => !shadowed,
        }
    })
}

/// Whose languages are asked for: `None` for the shared ones, else those of a space on top of them.
pub type Scope<'a> = Option<&'a str>;

/// The most languages a space may add.
const MAX_OWN_PLUGINS: usize = 20;

/// The languages: lookups and changes. A [`Lang`] is a position in the set; replacing a plugin keeps its position,
/// and a space replacing a shared one gets a position of its own.
pub struct Registry;

impl Registry {
    pub(crate) fn plugin(lang: Lang) -> Arc<Plugin> {
        let slots = slots();
        let slot = slots.get(usize::from(lang.0)).unwrap_or(&slots[0]);
        slot.plugin.clone()
    }

    /// Every language currently accepting files.
    pub fn langs(scope: Scope<'_>) -> Vec<Lang> {
        visible(&slots(), scope)
            .filter(|(_, slot)| slot.enabled)
            .map(|(index, _)| Lang(index as u16))
            .collect()
    }

    /// A language by id or alias, case-insensitive.
    pub fn find(scope: Scope<'_>, name: &str) -> Option<Lang> {
        let wanted = name.to_ascii_lowercase();
        visible(&slots(), scope).find_map(|(index, slot)| {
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
    pub fn of_file(scope: Scope<'_>, path: &Path) -> Option<Lang> {
        let file_name = path.file_name()?.to_str()?;
        visible(&slots(), scope).find_map(|(index, slot)| {
            (slot.enabled && slot.plugin.accepts(file_name)).then_some(Lang(index as u16))
        })
    }

    pub fn list(scope: Scope<'_>) -> Vec<PluginInfo> {
        visible(&slots(), scope)
            .map(|(_, slot)| info(&slot.plugin, slot.enabled))
            .collect()
    }

    fn with<R>(scope: Scope<'_>, id: &str, read: impl FnOnce(&Slot) -> R) -> Option<R> {
        let slots = slots();
        visible(&slots, scope)
            .find(|(_, slot)| slot.plugin.manifest.id == id)
            .map(|(_, slot)| read(slot))
    }

    pub fn info(scope: Scope<'_>, id: &str) -> Option<PluginInfo> {
        Self::with(scope, id, |slot| info(&slot.plugin, slot.enabled))
    }

    /// The manifest of a plugin, as it is loaded.
    pub fn manifest(scope: Scope<'_>, id: &str) -> Option<super::manifest::Manifest> {
        Self::with(scope, id, |slot| slot.plugin.manifest.clone())
    }

    /// The files of a plugin, as an archive would hold them.
    pub fn assets(scope: Scope<'_>, id: &str) -> Option<Assets> {
        Self::with(scope, id, |slot| slot.plugin.assets().clone())
    }

    /// Adds a plugin, or replaces the one with the same id. Files already parsed keep the plugin they were read with.
    pub fn install(scope: Scope<'_>, assets: Assets) -> Result<PluginInfo, PluginError> {
        let plugin = Plugin::build(assets, false).map_err(PluginError::Invalid)?;
        let id = plugin.manifest.id.clone();
        let mut guard = SLOTS
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut next: Vec<Slot> = guard.iter().map(Slot::copy).collect();
        for (_, slot) in visible(&next, scope).filter(|(_, slot)| slot.enabled) {
            if slot.plugin.manifest.id != id {
                claims(&slot.plugin, &plugin)?;
            }
        }
        let info = info(&plugin, true);
        let plugin = Arc::new(plugin);
        let same = |slot: &Slot| slot.owner.as_deref() == scope && slot.plugin.manifest.id == id;
        match next.iter().position(same) {
            Some(position) => {
                next[position].plugin = plugin;
                next[position].enabled = true;
            }
            None => {
                let own = next
                    .iter()
                    .filter(|slot| scope.is_some() && slot.owner.as_deref() == scope)
                    .count();
                if own >= MAX_OWN_PLUGINS || next.len() >= usize::from(u16::MAX) {
                    return Err(PluginError::Conflict("too many plugins".to_owned()));
                }
                next.push(Slot {
                    plugin,
                    enabled: true,
                    owner: scope.map(Arc::from),
                });
            }
        }
        *guard = Arc::new(next);
        Ok(info)
    }

    /// Removes an added plugin; for a language it replaced, drops the replacement and restores the one below.
    pub fn remove(scope: Scope<'_>, id: &str) -> Result<PluginInfo, PluginError> {
        let mut guard = SLOTS
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut next: Vec<Slot> = guard.iter().map(Slot::copy).collect();
        let position = next.iter().position(|slot| {
            slot.owner.as_deref() == scope && slot.enabled && slot.plugin.manifest.id == id
        });
        let Some(position) = position else {
            return Err(
                if visible(&next, scope).any(|(_, slot)| slot.plugin.manifest.id == id) {
                    PluginError::Conflict(format!(
                        "{id} is a default language and has not been replaced: nothing to remove"
                    ))
                } else {
                    PluginError::NotFound(id.to_owned())
                },
            );
        };
        if scope.is_none() && DEFAULT_IDS.contains(&id) {
            if next[position].plugin.builtin {
                return Err(PluginError::Conflict(format!(
                    "{id} is a default language and has not been replaced: nothing to remove"
                )));
            }
            let restored =
                Plugin::build(embedded_assets(id), true).map_err(PluginError::Invalid)?;
            next[position].plugin = Arc::new(restored);
        } else {
            next[position].enabled = false;
        }
        // what the space sees under this id now: its own removed plugin only when nothing is below
        let removed = info(&next[position].plugin, next[position].enabled);
        let info = visible(&next, scope)
            .find(|(_, slot)| slot.plugin.manifest.id == id)
            .map_or(removed, |(_, slot)| info(&slot.plugin, slot.enabled));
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
