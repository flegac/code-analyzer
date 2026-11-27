//! Data models read from a live database: the schemas, tables and views, their columns and keys, and the graph of the
//! relations they make. Nothing here knows about source code: a data model is a project of its own kind, told apart by
//! the `database` domain of its graph.

mod graph;
mod infer;
mod introspect;
mod model;
mod uri;

pub use graph::{DOMAIN, to_graph, to_graph_with};
pub use infer::infer_references;
pub use introspect::introspect;
pub use model::{Column, DataModel, Engine, ForeignKey, RelationKind, Table};
pub use uri::{Credentials, DatabaseUri};
