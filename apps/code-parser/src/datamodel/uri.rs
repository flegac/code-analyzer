//! The address of a database: its engine, the database to read, and what of it may be kept (never the password).

use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
use url::Url;

use super::Engine;

const MAX_URI_LEN: usize = 500;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DatabaseUri {
    engine: Engine,
    url: Url,
}

impl DatabaseUri {
    /// An address like `postgres://user@host:5432/shop`, `mysql://user@host/shop` or `sqlite:///data/shop.db`; a
    /// `password` given apart replaces the one of the address.
    pub fn parse(text: &str, password: Option<&str>) -> Result<Self, String> {
        let text = text.trim();
        if text.len() > MAX_URI_LEN || text.chars().any(char::is_control) {
            return Err("the database address is too long or holds control characters".into());
        }
        let mut url =
            Url::parse(text).map_err(|error| format!("not a database address: {error}"))?;
        let engine = match url.scheme() {
            "postgres" | "postgresql" => Engine::Postgres,
            "mysql" | "mariadb" => Engine::Mysql,
            "sqlite" => Engine::Sqlite,
            other => {
                return Err(format!(
                    "{other}:// databases are not supported (postgres, mysql, mariadb, sqlite)"
                ));
            }
        };
        if engine == Engine::Mysql && url.scheme() != "mysql" {
            url = Url::parse(&format!("mysql{}", &text[url.scheme().len()..]))
                .map_err(|error| error.to_string())?;
        }
        if engine != Engine::Sqlite && url.host_str().is_none_or(str::is_empty) {
            return Err("the database address has no host".into());
        }
        if engine == Engine::Sqlite
            && url.path().trim_matches('/').is_empty()
            && url.host_str().is_none_or(str::is_empty)
        {
            return Err("a SQLite address names a file: sqlite:///path/to/file.db".into());
        }
        if let Some(password) = password.filter(|password| !password.is_empty()) {
            url.set_password(Some(password))
                .map_err(|()| "this address cannot hold a password")?;
        }
        Ok(Self { engine, url })
    }

    pub fn engine(&self) -> Engine {
        self.engine
    }

    /// The address to connect with, password included.
    pub fn connection(&self) -> &str {
        self.url.as_str()
    }

    /// The address without its password: what is shown and kept.
    pub fn redacted(&self) -> String {
        let mut url = self.url.clone();
        let _ = url.set_password(None);
        url.to_string()
    }

    /// The database named by the address (`shop` in `postgres://host/shop`), if any.
    pub fn database(&self) -> Option<String> {
        match self.engine {
            Engine::Sqlite => None,
            _ => self
                .url
                .path_segments()?
                .next()
                .filter(|name| !name.is_empty())
                .map(str::to_owned),
        }
    }

    /// The file of a SQLite database.
    pub fn file(&self) -> Option<PathBuf> {
        (self.engine == Engine::Sqlite).then(|| {
            let host = self.url.host_str().unwrap_or_default();
            let path = percent_decode_str(self.url.path())
                .decode_utf8_lossy()
                .into_owned();
            // `sqlite:///C:/data/x.db` on Windows, `sqlite://data/x.db` relative
            let path = match path.as_bytes() {
                [b'/', drive, b':', ..] if drive.is_ascii_alphabetic() => path[1..].to_owned(),
                _ if !host.is_empty() => format!("{host}{path}"),
                _ => path,
            };
            PathBuf::from(path)
        })
    }

    /// The address with the file of a SQLite database made absolute from `root` when it is relative.
    pub fn rooted(self, root: &Path) -> Self {
        match self.file() {
            Some(file) if file.is_relative() => {
                let absolute = root.join(file).to_string_lossy().replace('\\', "/");
                let path = if absolute.starts_with('/') {
                    absolute
                } else {
                    format!("/{absolute}")
                };
                let mut url = self.url;
                url.set_host(None).ok();
                url.set_path(&path);
                Self { url, ..self }
            }
            _ => self,
        }
    }

    /// The name of a project made from the database: the database, else the file, else the host.
    pub fn project_name(&self) -> String {
        let name = match self.engine {
            Engine::Sqlite => self.file().and_then(|file| {
                file.file_stem()
                    .map(|stem| stem.to_string_lossy().into_owned())
            }),
            _ => self.database(),
        };
        name.or_else(|| self.url.host_str().map(str::to_owned))
            .unwrap_or_else(|| "database".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_everything_but_the_password() {
        let uri = DatabaseUri::parse(
            "postgresql://shop:s3cret@db.local:5433/shop?sslmode=require",
            None,
        )
        .unwrap();
        assert_eq!(uri.engine(), Engine::Postgres);
        assert_eq!(
            uri.redacted(),
            "postgresql://shop@db.local:5433/shop?sslmode=require"
        );
        assert!(uri.connection().contains("s3cret"));
        assert_eq!(uri.database().as_deref(), Some("shop"));
        assert_eq!(uri.project_name(), "shop");
    }

    #[test]
    fn takes_a_password_given_apart() {
        let uri =
            DatabaseUri::parse("mariadb://root@localhost/employees", Some("p@ss/word")).unwrap();
        assert_eq!(uri.engine(), Engine::Mysql);
        assert!(
            uri.connection()
                .starts_with("mysql://root:p%40ss%2Fword@localhost")
        );
        assert_eq!(uri.redacted(), "mysql://root@localhost/employees");
    }

    #[test]
    fn reads_the_file_of_a_sqlite_database() {
        let uri = DatabaseUri::parse("sqlite:///var/data/chinook%20v2.db", None).unwrap();
        assert_eq!(uri.file(), Some(PathBuf::from("/var/data/chinook v2.db")));
        assert_eq!(uri.project_name(), "chinook v2");
        assert_eq!(
            DatabaseUri::parse("sqlite:///C:/data/x.db", None)
                .unwrap()
                .file(),
            Some(PathBuf::from("C:/data/x.db"))
        );
        let relative = DatabaseUri::parse("sqlite://data/x.db", None)
            .unwrap()
            .rooted(Path::new("/srv"));
        assert_eq!(relative.file(), Some(PathBuf::from("/srv/data/x.db")));
    }

    #[test]
    fn refuses_what_is_no_database() {
        for text in [
            "https://github.com/a/b",
            "postgres:///shop",
            "sqlite://",
            "nonsense",
        ] {
            assert!(DatabaseUri::parse(text, None).is_err(), "{text}");
        }
    }
}
