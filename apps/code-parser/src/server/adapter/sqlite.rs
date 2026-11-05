//! The catalogue kept in a SQLite database: listing the projects reads one table instead of every graph. The graphs
//! themselves stay in files; the catalogue only holds what is asked about them.

use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::server::model::{CatalogEntry, ProjectError, ProjectSource, is_valid_name};
use crate::server::port::Catalogue;

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS projects (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        languages    TEXT NOT NULL,
        nodes        INTEGER NOT NULL,
        edges        INTEGER NOT NULL,
        generated_at TEXT,
        revision     TEXT,
        stale        INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sources (
        id     TEXT PRIMARY KEY,
        source TEXT NOT NULL
    );
";

/// Bumped with every change of the tables above. The catalogue is derived from the project folders, so a database of
/// another version is dropped and filled again at startup rather than migrated (see `Library::index_missing`).
const SCHEMA_VERSION: i64 = 1;

const COLUMNS: &str = "id, name, languages, nodes, edges, generated_at, revision, stale";

pub struct SqliteCatalogue {
    connection: Mutex<Connection>,
}

impl SqliteCatalogue {
    /// Opens (and creates when missing) the database file.
    pub fn open(path: &Path) -> Result<Self, ProjectError> {
        if let Some(folder) = path
            .parent()
            .filter(|folder| !folder.as_os_str().is_empty())
        {
            std::fs::create_dir_all(folder).map_err(storage)?;
        }
        Self::with(Connection::open(path).map_err(storage)?)
    }

    #[cfg(test)]
    pub fn in_memory() -> Result<Self, ProjectError> {
        Self::with(Connection::open_in_memory().map_err(storage)?)
    }

    fn with(connection: Connection) -> Result<Self, ProjectError> {
        connection
            .pragma_update(None, "journal_mode", "WAL")
            .map_err(storage)?;
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(storage)?;
        if version != SCHEMA_VERSION {
            connection
                .execute_batch("DROP TABLE IF EXISTS projects; DROP TABLE IF EXISTS sources;")
                .map_err(storage)?;
            connection
                .pragma_update(None, "user_version", SCHEMA_VERSION)
                .map_err(storage)?;
        }
        connection.execute_batch(SCHEMA).map_err(storage)?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    fn connection(&self) -> MutexGuard<'_, Connection> {
        self.connection
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn valid(name: &str) -> Result<(), ProjectError> {
        if is_valid_name(name) {
            Ok(())
        } else {
            Err(ProjectError::InvalidName(name.to_owned()))
        }
    }

    fn entry_of(row: &Row<'_>) -> rusqlite::Result<CatalogEntry> {
        let languages: String = row.get(2)?;
        Ok(CatalogEntry {
            id: row.get(0)?,
            name: row.get(1)?,
            languages: serde_json::from_str(&languages).unwrap_or_default(),
            nodes: row.get::<_, i64>(3)? as usize,
            edges: row.get::<_, i64>(4)? as usize,
            generated_at: row.get(5)?,
            revision: row.get(6)?,
            stale: row.get(7)?,
            refreshing: false,
        })
    }
}

fn storage(error: impl std::fmt::Display) -> ProjectError {
    ProjectError::Storage(error.to_string())
}

impl Catalogue for SqliteCatalogue {
    fn list(&self) -> Vec<CatalogEntry> {
        let connection = self.connection();
        let Ok(mut statement) = connection.prepare(&format!(
            "SELECT {COLUMNS} FROM projects ORDER BY generated_at DESC, name ASC"
        )) else {
            return Vec::new();
        };
        statement
            .query_map([], Self::entry_of)
            .map(|rows| rows.filter_map(Result::ok).collect())
            .unwrap_or_default()
    }

    fn entry(&self, name: &str) -> Result<CatalogEntry, ProjectError> {
        Self::valid(name)?;
        self.connection()
            .query_row(
                &format!("SELECT {COLUMNS} FROM projects WHERE id = ?1"),
                [name],
                Self::entry_of,
            )
            .optional()
            .map_err(storage)?
            .ok_or_else(|| ProjectError::NotFound(name.to_owned()))
    }

    fn source(&self, name: &str) -> Result<Option<ProjectSource>, ProjectError> {
        Self::valid(name)?;
        let text: Option<String> = self
            .connection()
            .query_row("SELECT source FROM sources WHERE id = ?1", [name], |row| {
                row.get(0)
            })
            .optional()
            .map_err(storage)?;
        Ok(text.and_then(|text| serde_json::from_str(&text).ok()))
    }

    fn save_source(&self, name: &str, source: &ProjectSource) -> Result<(), ProjectError> {
        Self::valid(name)?;
        let text = serde_json::to_string(source).map_err(storage)?;
        self.connection()
            .execute(
                "INSERT INTO sources (id, source) VALUES (?1, ?2)
                 ON CONFLICT(id) DO UPDATE SET source = excluded.source",
                params![name, text],
            )
            .map(drop)
            .map_err(storage)
    }

    fn record(&self, entry: &CatalogEntry) -> Result<(), ProjectError> {
        Self::valid(&entry.id)?;
        let languages = serde_json::to_string(&entry.languages).map_err(storage)?;
        self.connection()
            .execute(
                "INSERT INTO projects (id, name, languages, nodes, edges, generated_at, revision, stale)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name, languages = excluded.languages, nodes = excluded.nodes,
                    edges = excluded.edges, generated_at = excluded.generated_at,
                    revision = excluded.revision, stale = excluded.stale",
                params![
                    entry.id,
                    entry.name,
                    languages,
                    entry.nodes as i64,
                    entry.edges as i64,
                    entry.generated_at,
                    entry.revision,
                    entry.stale
                ],
            )
            .map(drop)
            .map_err(storage)
    }

    fn forget(&self, name: &str) -> Result<(), ProjectError> {
        Self::valid(name)?;
        let connection = self.connection();
        for table in ["projects", "sources"] {
            connection
                .execute(&format!("DELETE FROM {table} WHERE id = ?1"), [name])
                .map_err(storage)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str, generated_at: &str) -> CatalogEntry {
        CatalogEntry {
            id: id.into(),
            name: id.into(),
            languages: vec!["rust".into()],
            nodes: 3,
            edges: 1,
            generated_at: Some(generated_at.into()),
            revision: None,
            stale: false,
            refreshing: false,
        }
    }

    #[test]
    fn lists_newest_first_and_updates_in_place() {
        let catalogue = SqliteCatalogue::in_memory().unwrap();
        catalogue.record(&entry("old", "2025-01-01")).unwrap();
        catalogue.record(&entry("new", "2026-01-01")).unwrap();

        let mut again = entry("old", "2027-01-01");
        again.nodes = 9;
        catalogue.record(&again).unwrap();

        let listed = catalogue.list();
        assert_eq!(
            listed.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(),
            ["old", "new"]
        );
        assert_eq!(catalogue.entry("old").unwrap().nodes, 9);
        assert_eq!(listed[1].languages, ["rust"]);
    }

    #[test]
    fn sources_are_kept_apart_and_forgotten_with_the_project() {
        let catalogue = SqliteCatalogue::in_memory().unwrap();
        let source = ProjectSource::of_folder("/code".into());
        catalogue.save_source("demo", &source).unwrap();
        catalogue.record(&entry("demo", "2026-01-01")).unwrap();
        assert_eq!(catalogue.source("demo").unwrap(), Some(source));

        catalogue.forget("demo").unwrap();

        assert_eq!(
            catalogue.entry("demo"),
            Err(ProjectError::NotFound("demo".into()))
        );
        assert_eq!(catalogue.source("demo").unwrap(), None);
    }

    #[test]
    fn a_name_cannot_be_anything() {
        let catalogue = SqliteCatalogue::in_memory().unwrap();
        assert!(matches!(
            catalogue.entry("a/b"),
            Err(ProjectError::InvalidName(_))
        ));
    }

    #[test]
    fn a_database_of_another_version_is_emptied() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("catalogue.db");
        SqliteCatalogue::open(&path)
            .unwrap()
            .record(&entry("demo", "2026-01-01"))
            .unwrap();
        Connection::open(&path)
            .unwrap()
            .pragma_update(None, "user_version", SCHEMA_VERSION - 1)
            .unwrap();

        let reopened = SqliteCatalogue::open(&path).unwrap();

        assert!(reopened.list().is_empty());
        reopened.record(&entry("again", "2026-01-01")).unwrap();
        assert_eq!(SqliteCatalogue::open(&path).unwrap().list().len(), 1);
    }

    #[test]
    fn survives_a_restart() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("nested/catalogue.db");
        SqliteCatalogue::open(&path)
            .unwrap()
            .record(&entry("demo", "2026-01-01"))
            .unwrap();

        assert_eq!(SqliteCatalogue::open(&path).unwrap().list().len(), 1);
    }
}
