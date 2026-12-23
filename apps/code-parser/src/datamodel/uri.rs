//! The address of a database: its engine, the database to read, and what of it may be kept (never the password).

use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use url::Url;

use super::Engine;

const MAX_URI_LEN: usize = 500;
const SQLITE_EXTENSIONS: &[&str] = &["db", "sqlite", "sqlite3", "db3"];

#[derive(Debug, Clone, PartialEq, Eq)]
enum Target {
    Server(Url),
    File(PathBuf),
}

/// The login of a database. Never printed: its `Debug` hides the password.
#[derive(Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct Credentials {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
}

impl std::fmt::Debug for Credentials {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Credentials")
            .field("user", &self.user.as_ref().map(|_| "…"))
            .field("password", &self.password.as_ref().map(|_| "…"))
            .finish()
    }
}

impl Credentials {
    pub fn is_empty(&self) -> bool {
        self.user.is_none() && self.password.is_none()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DatabaseUri {
    engine: Engine,
    target: Target,
}

impl DatabaseUri {
    /// An address like `postgres://user@host:5432/shop` or `mysql://user@host/shop` (a driver after the engine, as
    /// SQLAlchemy writes it, `postgresql+psycopg://`, is left out), a SQLite file as `sqlite:///data/shop.db`,
    /// `sqlite:///C:/data/shop.db` or simply its path (`C:\data\shop.db`, `shop.sqlite`); a `user` and a `password`
    /// given apart replace those of the address.
    pub fn parse(text: &str, user: Option<&str>, password: Option<&str>) -> Result<Self, String> {
        let text = text.trim();
        if text.len() > MAX_URI_LEN || text.chars().any(char::is_control) {
            return Err("the database address is too long or holds control characters".into());
        }
        let text = without_driver(text);
        let text = text.as_str();
        if let Some(file) = sqlite_file(text) {
            if file.as_os_str().is_empty() {
                return Err("a SQLite address names a file: sqlite:///path/to/file.db".into());
            }
            return Ok(Self {
                engine: Engine::Sqlite,
                target: Target::File(file),
            });
        }
        let mut url =
            Url::parse(text).map_err(|error| format!("not a database address: {error}"))?;
        let engine = match url.scheme() {
            "postgres" | "postgresql" => Engine::Postgres,
            "mysql" | "mariadb" => Engine::Mysql,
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
        if url.host_str().is_none_or(str::is_empty) {
            return Err("the database address has no host".into());
        }
        if let Some(user) = user.map(str::trim).filter(|user| !user.is_empty()) {
            url.set_username(user)
                .map_err(|()| "this address cannot hold a user")?;
        }
        if let Some(password) = password.filter(|password| !password.is_empty()) {
            url.set_password(Some(password))
                .map_err(|()| "this address cannot hold a password")?;
        }
        Ok(Self {
            engine,
            target: Target::Server(url),
        })
    }

    pub fn engine(&self) -> Engine {
        self.engine
    }

    /// The address to connect with, password included.
    pub fn connection(&self) -> String {
        match &self.target {
            Target::Server(url) => url.to_string(),
            Target::File(file) => sqlite_address(file),
        }
    }

    /// The address to connect to from a container: `host` stands for this machine when the address names it
    /// (`localhost`), since there it would name the container.
    pub fn through(mut self, host: &str) -> Self {
        if let Target::Server(url) = &mut self.target
            && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        {
            // a name that cannot be set leaves the address as it was, and the connection says why it fails
            let _ = url.set_host(Some(host));
        }
        self
    }

    /// The address without its password: what is shown and kept.
    pub fn redacted(&self) -> String {
        match &self.target {
            Target::Server(url) => {
                let mut url = url.clone();
                let _ = url.set_password(None);
                url.to_string()
            }
            Target::File(file) => sqlite_address(file),
        }
    }

    /// The address with neither user nor password: what is shown to the user, kept with the project, and the key under
    /// which its login is stored.
    pub fn public(&self) -> String {
        match &self.target {
            Target::Server(url) => {
                let mut url = url.clone();
                let _ = url.set_username("");
                let _ = url.set_password(None);
                url.to_string()
            }
            Target::File(file) => sqlite_address(file),
        }
    }

    /// The login the address holds (decoded), if any.
    pub fn credentials(&self) -> Credentials {
        let Target::Server(url) = &self.target else {
            return Credentials::default();
        };
        let decode = |text: &str| percent_decode_str(text).decode_utf8_lossy().into_owned();
        Credentials {
            user: Some(url.username())
                .filter(|user| !user.is_empty())
                .map(decode),
            password: url.password().map(decode),
        }
    }

    /// The address with the user and the password of `login`, where it has them.
    pub fn with_credentials(mut self, login: &Credentials) -> Self {
        if let Target::Server(url) = &mut self.target {
            if let Some(user) = login.user.as_deref().filter(|user| !user.is_empty()) {
                let _ = url.set_username(user);
            }
            if let Some(password) = login
                .password
                .as_deref()
                .filter(|password| !password.is_empty())
            {
                let _ = url.set_password(Some(password));
            }
        }
        self
    }

    /// The database named by the address (`shop` in `postgres://host/shop`), if any.
    pub fn database(&self) -> Option<String> {
        match &self.target {
            Target::Server(url) => url
                .path_segments()?
                .next()
                .filter(|name| !name.is_empty())
                .map(str::to_owned),
            Target::File(_) => None,
        }
    }

    /// The file of a SQLite database.
    pub fn file(&self) -> Option<PathBuf> {
        match &self.target {
            Target::File(file) => Some(file.clone()),
            Target::Server(_) => None,
        }
    }

    /// The address with the file of a SQLite database made absolute from `root` when it is relative.
    pub fn rooted(self, root: &Path) -> Self {
        match self.target {
            Target::File(file) if file.is_relative() => Self {
                target: Target::File(root.join(file)),
                ..self
            },
            _ => self,
        }
    }

    /// The name of a project made from the database: its server and port, then the database when the address names
    /// one (`localhost-5432-shop`); the name of the file for SQLite.
    pub fn project_name(&self) -> String {
        match &self.target {
            Target::File(file) => file.file_stem().map_or_else(
                || "database".into(),
                |stem| stem.to_string_lossy().into_owned(),
            ),
            Target::Server(url) => {
                let port = url.port().unwrap_or(match self.engine {
                    Engine::Postgres => 5432,
                    _ => 3306,
                });
                let host = url
                    .host_str()
                    .unwrap_or("database")
                    .trim_matches(['[', ']']);
                [
                    Some(host.to_owned()),
                    Some(port.to_string()),
                    self.database(),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join("-")
            }
        }
    }
}

/// The file a SQLite address names, read as a path whatever the slashes: `sqlite:///data/x.db` (absolute),
/// `sqlite:///C:/x.db` and `sqlite://C:\x.db` (Windows), `sqlite://data/x.db` and `sqlite:x.db` (relative), or a path
/// alone that ends like a SQLite file. `None` when the text is no SQLite address.
/// `postgresql+psycopg://…` as `postgresql://…`: the driver of a client library means nothing here.
fn without_driver(text: &str) -> String {
    match text.split_once("://") {
        Some((scheme, rest)) if scheme.contains('+') => {
            format!("{}://{rest}", scheme.split('+').next().unwrap_or(scheme))
        }
        _ => match text.split_once(':') {
            Some((scheme, rest))
                if scheme.contains('+') && scheme.to_ascii_lowercase().starts_with("sqlite") =>
            {
                format!("sqlite:{rest}")
            }
            _ => text.to_owned(),
        },
    }
}

fn sqlite_file(text: &str) -> Option<PathBuf> {
    let rest = match text.get(..7) {
        Some(scheme) if scheme.eq_ignore_ascii_case("sqlite:") => &text[7..],
        _ => {
            let extension = Path::new(text).extension()?.to_str()?;
            let plain = !text.contains("://")
                && SQLITE_EXTENSIONS
                    .iter()
                    .any(|known| known.eq_ignore_ascii_case(extension));
            return plain.then(|| PathBuf::from(text));
        }
    };
    let rest = rest.strip_prefix("//").unwrap_or(rest);
    let rest = rest.split('?').next().unwrap_or_default();
    let path = percent_decode_str(rest).decode_utf8_lossy().into_owned();
    let path = match path.as_bytes() {
        [b'/', drive, b':', ..] if drive.is_ascii_alphabetic() => path[1..].to_owned(),
        _ => path,
    };
    Some(PathBuf::from(path))
}

fn sqlite_address(file: &Path) -> String {
    let path = file.to_string_lossy().replace('\\', "/");
    if path.starts_with('/') {
        format!("sqlite://{path}")
    } else {
        format!("sqlite:///{path}")
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn localhost_names_the_machine_from_a_container() {
        let parse = |text| super::DatabaseUri::parse(text, None, None).unwrap();
        let reached =
            parse("postgresql+psycopg://a:b@localhost:5432/shop").through("host.docker.internal");

        assert_eq!(
            reached.connection(),
            "postgresql://a:b@host.docker.internal:5432/shop"
        );
        let elsewhere = parse("postgres://db.example:5432/shop");
        assert_eq!(elsewhere.clone().through("host.docker.internal"), elsewhere);
    }

    use super::*;

    #[test]
    fn keeps_everything_but_the_password() {
        let uri = DatabaseUri::parse(
            "postgresql://shop:s3cret@db.local:5433/shop?sslmode=require",
            None,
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
        assert_eq!(uri.project_name(), "db.local-5433-shop");
    }

    #[test]
    fn shows_and_keeps_no_login_at_all() {
        let uri = DatabaseUri::parse("postgres://shop:p%40ss@db.local/shop", None, None).unwrap();
        assert_eq!(uri.public(), "postgres://db.local/shop");
        let login = uri.credentials();
        assert_eq!(login.user.as_deref(), Some("shop"));
        assert_eq!(login.password.as_deref(), Some("p@ss"));
        assert!(!format!("{login:?}").contains("p@ss"));
        let bare = DatabaseUri::parse("postgres://db.local/shop", None, None).unwrap();
        assert!(bare.credentials().is_empty());
        assert_eq!(
            bare.with_credentials(&login).connection(),
            "postgres://shop:p%40ss@db.local/shop"
        );
        assert_eq!(
            DatabaseUri::parse("sqlite:///data/x.db", None, None)
                .unwrap()
                .public(),
            "sqlite:///data/x.db"
        );
    }

    #[test]
    fn leaves_out_the_driver_of_a_client_library() {
        let uri = DatabaseUri::parse(
            "postgresql+psycopg://chess:chess@localhost:5432/chess_warehouse",
            None,
            None,
        )
        .unwrap();
        assert_eq!(uri.engine(), Engine::Postgres);
        assert_eq!(
            uri.redacted(),
            "postgresql://chess@localhost:5432/chess_warehouse"
        );
        assert_eq!(uri.project_name(), "localhost-5432-chess_warehouse");
        assert_eq!(
            DatabaseUri::parse("mysql+pymysql://db.lan", None, None)
                .unwrap()
                .project_name(),
            "db.lan-3306"
        );
        assert_eq!(
            DatabaseUri::parse("sqlite+pysqlite:///data/x.db", None, None)
                .unwrap()
                .file(),
            Some(PathBuf::from("/data/x.db"))
        );
    }

    #[test]
    fn takes_a_user_and_a_password_given_apart() {
        let uri =
            DatabaseUri::parse("postgres://localhost/shop", Some("reader"), Some("pw")).unwrap();
        assert_eq!(uri.connection(), "postgres://reader:pw@localhost/shop");
        assert_eq!(uri.redacted(), "postgres://reader@localhost/shop");
    }

    #[test]
    fn takes_a_password_given_apart() {
        let uri = DatabaseUri::parse(
            "mariadb://root@localhost/employees",
            None,
            Some("p@ss/word"),
        )
        .unwrap();
        assert_eq!(uri.engine(), Engine::Mysql);
        assert!(
            uri.connection()
                .starts_with("mysql://root:p%40ss%2Fword@localhost")
        );
        assert_eq!(uri.redacted(), "mysql://root@localhost/employees");
    }

    #[test]
    fn reads_the_file_of_a_sqlite_database_however_it_is_written() {
        let file = |text: &str| {
            DatabaseUri::parse(text, None, None)
                .unwrap()
                .file()
                .unwrap()
        };
        assert_eq!(
            file("sqlite:///var/data/chinook%20v2.db"),
            PathBuf::from("/var/data/chinook v2.db")
        );
        assert_eq!(
            file("sqlite:///var/data/my shop.db"),
            PathBuf::from("/var/data/my shop.db")
        );
        for windows in [
            "sqlite:///C:/data/x.db",
            "sqlite://C:/data/x.db",
            "SQLite://C:/data/x.db?mode=ro",
        ] {
            assert_eq!(file(windows), PathBuf::from("C:/data/x.db"), "{windows}");
        }
        assert_eq!(
            file(r"sqlite://C:\data\x.db"),
            PathBuf::from(r"C:\data\x.db")
        );
        assert_eq!(
            file(r"C:\Users\Flo\Documents\shop.sqlite"),
            PathBuf::from(r"C:\Users\Flo\Documents\shop.sqlite")
        );
        assert_eq!(file("/srv/shop.db"), PathBuf::from("/srv/shop.db"));
        assert_eq!(file("sqlite:shop.db"), PathBuf::from("shop.db"));
        assert_eq!(
            DatabaseUri::parse("sqlite:///var/data/chinook%20v2.db", None, None)
                .unwrap()
                .project_name(),
            "chinook v2"
        );
        let relative = DatabaseUri::parse("sqlite://data/x.db", None, None)
            .unwrap()
            .rooted(Path::new("/srv"));
        assert_eq!(relative.file(), Some(PathBuf::from("/srv/data/x.db")));
        assert_eq!(relative.redacted(), "sqlite:///srv/data/x.db");
    }

    #[test]
    fn refuses_what_is_no_database() {
        for text in [
            "https://github.com/a/b",
            "postgres:///shop",
            "sqlite://",
            "nonsense",
            "notes.txt",
        ] {
            assert!(DatabaseUri::parse(text, None, None).is_err(), "{text}");
        }
    }
}
