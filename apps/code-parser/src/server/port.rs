//! The ports of the server: what the services need from the outside world, as traits. Adapters implement them
//! (files, SQLite, yaml folders today); the services only know these, so a technology is replaced by writing one
//! more adapter and choosing it in `server/mod.rs`.

use std::path::Path;

use serde_json::{Map, Value};

use super::model::{
    CatalogEntry, DocumentError, DocumentSummary, Identity, PluginsError, ProjectError,
    ProjectSource,
};
use crate::datamodel::Credentials;
use crate::graph::CodeGraph;
use crate::lang::Assets;

/// The metadata of the projects: what the catalogue lists and what a live session needs to open one.
pub trait Catalogue: Send + Sync {
    /// Every project, the most recently generated first.
    fn list(&self) -> Vec<CatalogEntry>;

    fn entry(&self, name: &str) -> Result<CatalogEntry, ProjectError>;

    /// Where the code of the project is, `None` when it is not known.
    fn source(&self, name: &str) -> Result<Option<ProjectSource>, ProjectError>;

    fn save_source(&self, name: &str, source: &ProjectSource) -> Result<(), ProjectError>;

    /// Notes that the graph of a project was written (or written again). A catalogue that reads its entries from
    /// the graphs themselves has nothing to do.
    fn record(&self, entry: &CatalogEntry) -> Result<(), ProjectError>;

    /// Drops what is known of a project that is removed.
    fn forget(&self, name: &str) -> Result<(), ProjectError>;
}

/// The documents of the projects: their graphs, their configs and the other json files kept with them.
pub trait ProjectFiles: Send + Sync {
    /// The projects that have a folder, graph or not.
    fn names(&self) -> Vec<String>;

    /// Where the code of the project is, as recorded next to its graph (or in the graph itself).
    fn recorded_source(&self, name: &str) -> Option<ProjectSource>;

    fn graph_document(&self, name: &str) -> Result<Vec<u8>, ProjectError>;

    /// Stores the graph and says where.
    fn save_graph(&self, name: &str, graph: &CodeGraph) -> Result<String, ProjectError>;

    fn config(&self, name: &str) -> Result<Map<String, Value>, ProjectError>;

    fn save_config(&self, name: &str, config: &Map<String, Value>) -> Result<(), ProjectError>;

    /// A json document of the project, never outside its folder.
    fn document(&self, name: &str, relative: &str) -> Result<Vec<u8>, ProjectError>;

    fn delete(&self, name: &str) -> Result<(), ProjectError>;
}

/// A catalogue of named yaml documents (placements, filters, styles).
pub trait DocumentStore: Send + Sync {
    fn list(&self) -> Vec<DocumentSummary>;
    fn read(&self, id: &str) -> Result<Value, DocumentError>;
    fn read_text(&self, id: &str) -> Result<String, DocumentError>;
    /// Stores the yaml text as it is, comments included, after checking it is a document the viewer can use.
    fn write_text(&self, id: &str, text: &str) -> Result<(), DocumentError>;
    /// Stores a document given as json (a comment-free yaml is written).
    fn write(&self, id: &str, document: &Value) -> Result<(), DocumentError>;
    fn delete(&self, id: &str) -> Result<(), DocumentError>;
}

/// Where the language plugins added at run time are kept, so they are still there at the next start.
pub trait PluginStore: Send + Sync {
    /// Every plugin kept, by id, with its files.
    fn load(&self) -> Result<Vec<(String, Assets)>, PluginsError>;

    /// Keeps a plugin, replacing the one of the same id.
    fn save(&self, id: &str, assets: &Assets) -> Result<(), PluginsError>;

    /// Forgets a plugin; none of that id is not an error.
    fn delete(&self, id: &str) -> Result<(), PluginsError>;
}

/// Brings the files of a git repository into a folder, so that the parser can read them.
pub trait GitFetcher: Send + Sync {
    /// Fetches the last commit of `uri` (of `reference`, a branch or a tag, when given) into `target`, a folder that
    /// does not exist yet. A private or local address is refused unless `private_network`. The message of the error
    /// tells what went wrong.
    fn fetch(
        &self,
        uri: &str,
        reference: Option<&str>,
        target: &Path,
        private_network: bool,
    ) -> Result<(), String>;
}

/// Where the logins of the databases are kept so that a data model can be read again without asking for them. They are
/// looked up by the address of the database, without its user and password.
pub trait Secrets: Send + Sync {
    fn get(&self, key: &str) -> Option<Credentials>;

    fn set(&self, key: &str, login: &Credentials) -> Result<(), String>;

    /// Forgets a login; none of that key is not an error.
    fn delete(&self, key: &str);
}

/// An account the server holds itself, when no identity provider does.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Account {
    pub name: String,
    /// The bcrypt hash of the password; the password itself is never kept.
    pub hash: String,
    pub admin: bool,
}

/// Where the accounts of the server are kept.
pub trait AccountStore: Send + Sync {
    fn all(&self) -> Result<Vec<Account>, String>;

    /// Keeps an account, replacing the one of the same name.
    fn save(&self, account: &Account) -> Result<(), String>;
}

/// A sign-in under way: what to keep until the provider sends the person back.
#[derive(Debug, Clone)]
pub struct SignIn {
    /// Where to send the browser.
    pub url: String,
    /// Comes back with the person, and ties the answer to this sign-in.
    pub state: String,
    pub nonce: String,
    pub verifier: String,
}

/// Who signs people in (OpenID Connect today): the server never sees a password.
pub trait IdentityProvider: Send + Sync {
    fn begin(&self) -> Result<SignIn, String>;

    /// Trades the code the provider sent back for the identity of the person, checked.
    fn complete(&self, sign_in: &SignIn, code: &str) -> Result<Identity, String>;
}
