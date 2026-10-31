//! Folder browsing for the viewer's file explorer: sub-folders of a folder and the places to start from.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;

const PROJECT_MARKERS: [&str; 6] = [
    ".git",
    "Cargo.toml",
    "package.json",
    "pyproject.toml",
    "setup.py",
    "tsconfig.json",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Folder {
    pub name: String,
    pub path: String,
    /// Looks like the root of a code base.
    pub project: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Listing {
    pub path: String,
    pub parent: Option<String>,
    pub folders: Vec<Folder>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Place {
    pub name: String,
    pub path: String,
}

/// The visible sub-folders of `path`, sorted by name.
pub fn list(path: &Path) -> io::Result<Listing> {
    let mut folders: Vec<Folder> = fs::read_dir(path)?
        .filter_map(Result::ok)
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            (!name.starts_with('.')).then(|| Folder {
                project: is_project(&entry.path()),
                path: display(&entry.path()),
                name,
            })
        })
        .collect();
    folders.sort_by_key(|folder| folder.name.to_lowercase());

    Ok(Listing {
        path: display(path),
        parent: path.parent().map(display),
        folders,
    })
}

/// Where the explorer can start: the repository, the home folder and the roots of the machine.
pub fn places(repo_root: &Path) -> Vec<Place> {
    let mut places = vec![Place {
        name: "Repository".into(),
        path: display(repo_root),
    }];
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"));
    if let Some(home) = home.map(PathBuf::from).filter(|home| home.is_dir()) {
        places.push(Place {
            name: "Home".into(),
            path: display(&home),
        });
    }
    places.extend(roots());
    places
}

/// Where the explorer opens: next to the repository, where its sibling projects usually are.
pub fn start(repo_root: &Path) -> PathBuf {
    repo_root.parent().unwrap_or(repo_root).to_path_buf()
}

fn roots() -> Vec<Place> {
    if cfg!(windows) {
        ('A'..='Z')
            .map(|letter| format!("{letter}:\\"))
            .filter(|root| Path::new(root).is_dir())
            .map(|root| Place {
                name: root.clone(),
                path: root,
            })
            .collect()
    } else {
        vec![Place {
            name: "/".into(),
            path: "/".into(),
        }]
    }
}

fn is_project(path: &Path) -> bool {
    PROJECT_MARKERS
        .iter()
        .any(|marker| path.join(marker).exists())
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_visible_folders_sorted_and_flags_projects() {
        let root = tempfile::tempdir().unwrap();
        for name in ["beta", "Alpha", ".hidden"] {
            fs::create_dir(root.path().join(name)).unwrap();
        }
        fs::write(root.path().join("beta/Cargo.toml"), "").unwrap();
        fs::write(root.path().join("file.txt"), "").unwrap();

        let listing = list(root.path()).unwrap();

        let names: Vec<_> = listing.folders.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["Alpha", "beta"]);
        assert_eq!(
            listing
                .folders
                .iter()
                .map(|f| f.project)
                .collect::<Vec<_>>(),
            [false, true]
        );
        assert_eq!(
            listing.parent.as_deref(),
            root.path().parent().and_then(Path::to_str)
        );
    }

    #[test]
    fn a_missing_folder_is_an_error() {
        let root = tempfile::tempdir().unwrap();

        assert!(list(&root.path().join("missing")).is_err());
    }

    #[test]
    fn places_start_with_the_repository() {
        let root = tempfile::tempdir().unwrap();

        let places = places(root.path());

        assert_eq!(places[0].name, "Repository");
        assert!(places.len() >= 2);
    }
}
