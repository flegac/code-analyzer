//! Reading the data model of a live database, read-only: the catalogue of the engine, never the data.

mod mysql;
mod postgres;
mod sqlite;

use std::collections::HashMap;
use std::time::Duration;

use anyhow::{Context, Result};

use super::{DataModel, DatabaseUri, Engine, Table};

/// How long a connection may take before the exploration gives up.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

/// The data model of the database at `uri`.
pub fn introspect(uri: &DatabaseUri) -> Result<DataModel> {
    let tables = match uri.engine() {
        Engine::Sqlite => sqlite::tables(&uri.file().context("a SQLite address names a file")?)?,
        Engine::Postgres | Engine::Mysql => {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .context("starting the database client")?;
            runtime.block_on(async {
                tokio::time::timeout(CONNECT_TIMEOUT * 4, remote(uri))
                    .await
                    .context("the database took too long to answer")?
            })?
        }
    };
    Ok(DataModel {
        engine: uri.engine(),
        tables,
    })
}

async fn remote(uri: &DatabaseUri) -> Result<Vec<Table>> {
    match uri.engine() {
        Engine::Postgres => postgres::tables(uri, CONNECT_TIMEOUT).await,
        _ => mysql::tables(uri, CONNECT_TIMEOUT).await,
    }
}

/// The tables being read, found again by schema and name, in the order they were met.
#[derive(Default)]
struct Tables {
    list: Vec<Table>,
    index: HashMap<(String, String), usize>,
}

impl Tables {
    fn add(&mut self, table: Table) {
        self.index
            .insert((table.schema.clone(), table.name.clone()), self.list.len());
        self.list.push(table);
    }

    fn get(&mut self, schema: &str, name: &str) -> Option<&mut Table> {
        let at = *self.index.get(&(schema.to_owned(), name.to_owned()))?;
        Some(&mut self.list[at])
    }

    fn finish(self) -> Vec<Table> {
        self.list
    }
}

/// Against real servers, when their addresses are given: `TEST_POSTGRES_URI`, `TEST_MYSQL_URI` (a database the test
/// may create tables in; they are dropped at the end).
#[cfg(test)]
mod tests;
