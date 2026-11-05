//! The plugins added at run time, kept as folders: `<dir>/<id>/plugin.json`, the grammars and the queries.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use crate::lang::Assets;
use crate::server::model::PluginsError;
use crate::server::port::PluginStore;

#[derive(Debug, Clone)]
pub struct FilePlugins {
    dir: PathBuf,
}

impl FilePlugins {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn folder(&self, id: &str) -> Result<PathBuf, PluginsError> {
        let plain = !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
        if plain {
            Ok(self.dir.join(id))
        } else {
            Err(PluginsError::Storage(format!("invalid plugin id {id:?}")))
        }
    }
}

fn storage(error: io::Error) -> PluginsError {
    PluginsError::Storage(error.to_string())
}

/// A path inside the plugin: relative, without `..`.
fn is_inside(path: &str) -> bool {
    Path::new(path)
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
}

fn read_folder(folder: &Path, base: &Path, assets: &mut Assets) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let path = entry?.path();
        if path.is_dir() {
            read_folder(&path, base, assets)?;
        } else if let Some(relative) = path.strip_prefix(base).ok().and_then(Path::to_str) {
            assets.insert(relative.replace('\\', "/"), fs::read(&path)?);
        }
    }
    Ok(())
}

impl PluginStore for FilePlugins {
    fn load(&self) -> Result<Vec<(String, Assets)>, PluginsError> {
        if !self.dir.is_dir() {
            return Ok(Vec::new());
        }
        let mut plugins = Vec::new();
        for entry in fs::read_dir(&self.dir).map_err(storage)? {
            let path = entry.map_err(storage)?.path();
            let Some(id) = path
                .file_name()
                .and_then(|name| name.to_str())
                .map(str::to_owned)
            else {
                continue;
            };
            if path.is_dir() {
                let mut assets = Assets::new();
                read_folder(&path, &path, &mut assets).map_err(storage)?;
                plugins.push((id, assets));
            }
        }
        plugins.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(plugins)
    }

    fn save(&self, id: &str, assets: &Assets) -> Result<(), PluginsError> {
        let folder = self.folder(id)?;
        if let Some(path) = assets.keys().find(|path| !is_inside(path)) {
            return Err(PluginsError::Storage(format!(
                "path {path:?} leaves the plugin"
            )));
        }
        // written beside, then swapped in: a failure never leaves half a plugin
        let staging = self.dir.join(format!(".{id}.new"));
        let _ = fs::remove_dir_all(&staging);
        for (path, bytes) in assets {
            let target = staging.join(path);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(storage)?;
            }
            fs::write(&target, bytes).map_err(storage)?;
        }
        let _ = fs::remove_dir_all(&folder);
        fs::rename(&staging, &folder).map_err(storage)
    }

    fn delete(&self, id: &str) -> Result<(), PluginsError> {
        match fs::remove_dir_all(self.folder(id)?) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(storage(error)),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assets() -> Assets {
        Assets::from([
            ("plugin.json".to_owned(), b"{}".to_vec()),
            ("queries/a.scm".to_owned(), b"(x)".to_vec()),
        ])
    }

    #[test]
    fn keeps_a_plugin_and_forgets_it() {
        let directory = tempfile::tempdir().unwrap();
        let store = FilePlugins::new(directory.path().join("plugins"));
        assert!(store.load().unwrap().is_empty());
        store.save("demo", &assets()).unwrap();
        store.save("demo", &assets()).unwrap();
        assert_eq!(store.load().unwrap(), vec![("demo".to_owned(), assets())]);
        store.delete("demo").unwrap();
        store.delete("demo").unwrap();
        assert!(store.load().unwrap().is_empty());
    }

    #[test]
    fn refuses_what_leaves_the_folder() {
        let directory = tempfile::tempdir().unwrap();
        let store = FilePlugins::new(directory.path().to_path_buf());
        assert!(store.save("../evil", &assets()).is_err());
        let mut escaping = assets();
        escaping.insert("../x".to_owned(), Vec::new());
        assert!(store.save("demo", &escaping).is_err());
    }
}
