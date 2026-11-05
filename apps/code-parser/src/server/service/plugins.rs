//! The language plugins: which languages the parser knows, and adding, replacing or removing one while it runs.
//! A plugin travels as a zip archive (`plugin.json`, the grammar `.wasm`, the `queries/*.scm`).

use std::io::{Cursor, Read, Write};
use std::sync::Arc;

use serde::Serialize;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::lang::manifest::Manifest;
use crate::lang::{Assets, MANIFEST_FILE, PluginError, PluginInfo, Registry};
use crate::server::model::PluginsError;
use crate::server::port::PluginStore;

/// An archive may not unpack to more than this.
const MAX_UNPACKED: u64 = 64 * 1024 * 1024;

/// A plugin as a client reads it: what the list says, and its manifest.
#[derive(Debug, Clone, Serialize)]
pub struct PluginDetail {
    #[serde(flatten)]
    pub info: PluginInfo,
    pub manifest: Manifest,
    /// The files of the plugin (queries, grammars) by path, with their size.
    pub files: Vec<PluginFile>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PluginFile {
    pub path: String,
    pub bytes: usize,
}

#[derive(Clone)]
pub struct Plugins {
    store: Arc<dyn PluginStore>,
}

impl Plugins {
    pub fn new(store: Arc<dyn PluginStore>) -> Self {
        Self { store }
    }

    /// Loads the plugins kept from an earlier run. One that no longer loads is reported and left out.
    pub fn restore(&self) -> usize {
        let kept = match self.store.load() {
            Ok(kept) => kept,
            Err(error) => {
                eprintln!("plugins: {error}");
                return 0;
            }
        };
        kept.into_iter()
            .filter(|(id, assets)| match Registry::install(assets.clone()) {
                Ok(_) => true,
                Err(error) => {
                    eprintln!("plugins: {id} not loaded: {error}");
                    false
                }
            })
            .count()
    }

    pub fn list(&self) -> Vec<PluginInfo> {
        Registry::list()
    }

    pub fn detail(&self, id: &str) -> Result<PluginDetail, PluginsError> {
        let (Some(info), Some(manifest), Some(assets)) = (
            Registry::info(id),
            Registry::manifest(id),
            Registry::assets(id),
        ) else {
            return Err(PluginError::NotFound(id.to_owned()).into());
        };
        let files = assets
            .iter()
            .map(|(path, bytes)| PluginFile {
                path: path.clone(),
                bytes: bytes.len(),
            })
            .collect();
        Ok(PluginDetail {
            info,
            manifest,
            files,
        })
    }

    /// Adds a plugin from its archive, or replaces the one with the same id. With `expected`, the archive has to be
    /// that plugin.
    pub fn install(
        &self,
        archive: &[u8],
        expected: Option<&str>,
    ) -> Result<PluginInfo, PluginsError> {
        let assets = unpack(archive)?;
        let found = manifest_id(&assets)?;
        if let Some(expected) = expected
            && expected != found
        {
            return Err(PluginsError::IdMismatch {
                expected: expected.to_owned(),
                found,
            });
        }
        let info = Registry::install(assets.clone())?;
        self.store.save(&info.id, &assets)?;
        Ok(info)
    }

    /// Removes a plugin added at run time (it no longer matches any file), or puts back the default language a
    /// plugin replaced.
    pub fn remove(&self, id: &str) -> Result<PluginInfo, PluginsError> {
        let info = Registry::remove(id)?;
        self.store.delete(id)?;
        Ok(info)
    }

    /// The archive of a plugin, to carry it to another server.
    pub fn archive(&self, id: &str) -> Result<Vec<u8>, PluginsError> {
        let assets = Registry::assets(id).ok_or_else(|| PluginError::NotFound(id.to_owned()))?;
        pack(&assets)
    }
}

fn archive_error(error: impl std::fmt::Display) -> PluginsError {
    PluginsError::Archive(error.to_string())
}

fn manifest_id(assets: &Assets) -> Result<String, PluginsError> {
    let bytes = assets
        .get(MANIFEST_FILE)
        .ok_or_else(|| PluginsError::Archive(format!("{MANIFEST_FILE} is missing")))?;
    let manifest: Manifest = serde_json::from_slice(bytes).map_err(archive_error)?;
    Ok(manifest.id)
}

/// The files of an archive. They may sit in one folder (`my-plugin/plugin.json`): that folder is the root.
fn unpack(archive: &[u8]) -> Result<Assets, PluginsError> {
    let mut zip = ZipArchive::new(Cursor::new(archive)).map_err(archive_error)?;
    let mut files = Vec::new();
    let mut total = 0u64;
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(archive_error)?;
        if !entry.is_file() {
            continue;
        }
        // `enclosed_name` refuses absolute paths and `..`
        let path = entry
            .enclosed_name()
            .and_then(|path| path.to_str().map(|path| path.replace('\\', "/")))
            .ok_or_else(|| PluginsError::Archive(format!("unsafe path {:?}", entry.name())))?;
        total += entry.size();
        if total > MAX_UNPACKED {
            return Err(PluginsError::Archive("the archive is too large".to_owned()));
        }
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).map_err(archive_error)?;
        files.push((path, bytes));
    }
    let root = files
        .iter()
        .map(|(path, _)| path.as_str())
        .filter(|path| *path == MANIFEST_FILE || path.ends_with(&format!("/{MANIFEST_FILE}")))
        .min_by_key(|path| path.len())
        .map(|path| {
            path.strip_suffix(MANIFEST_FILE)
                .unwrap_or_default()
                .to_owned()
        })
        .ok_or_else(|| PluginsError::Archive(format!("{MANIFEST_FILE} is missing")))?;
    Ok(files
        .into_iter()
        .filter_map(|(path, bytes)| {
            path.strip_prefix(&root)
                .map(|path| (path.to_owned(), bytes))
        })
        .collect())
}

fn pack(assets: &Assets) -> Result<Vec<u8>, PluginsError> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default();
    for (path, bytes) in assets {
        writer.start_file(path, options).map_err(archive_error)?;
        writer.write_all(bytes).map_err(archive_error)?;
    }
    Ok(writer.finish().map_err(archive_error)?.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assets() -> Assets {
        Assets::from([
            (MANIFEST_FILE.to_owned(), br#"{"id":"demo"}"#.to_vec()),
            ("queries/a.scm".to_owned(), b"(x)".to_vec()),
        ])
    }

    #[test]
    fn an_archive_round_trips() {
        assert_eq!(unpack(&pack(&assets()).unwrap()).unwrap(), assets());
    }

    #[test]
    fn the_plugin_may_sit_in_a_folder_of_the_archive() {
        let nested: Assets = assets()
            .into_iter()
            .map(|(path, bytes)| (format!("demo-plugin/{path}"), bytes))
            .collect();
        assert_eq!(unpack(&pack(&nested).unwrap()).unwrap(), assets());
    }

    #[test]
    fn an_archive_without_manifest_is_refused() {
        let mut files = assets();
        files.remove(MANIFEST_FILE);
        assert!(matches!(
            unpack(&pack(&files).unwrap()),
            Err(PluginsError::Archive(_))
        ));
    }

    #[test]
    fn what_is_not_an_archive_is_refused() {
        assert!(matches!(
            unpack(b"not a zip"),
            Err(PluginsError::Archive(_))
        ));
    }
}
