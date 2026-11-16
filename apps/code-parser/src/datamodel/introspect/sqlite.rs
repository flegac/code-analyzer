//! SQLite: the schema table and the pragmas of a file, opened read-only.

use std::path::Path;

use anyhow::{Context, Result, bail};
use rusqlite::{Connection, OpenFlags};

use super::Tables;
use crate::datamodel::{Column, ForeignKey, RelationKind, Table};

const SCHEMA: &str = "main";

pub(super) fn tables(file: &Path) -> Result<Vec<Table>> {
    if !file.is_file() {
        bail!("{} is not a file", file.display());
    }
    let connection = Connection::open_with_flags(
        file,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .with_context(|| format!("opening {}", file.display()))?;
    let mut tables = Tables::default();
    let mut statement = connection.prepare(
        "SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name",
    )?;
    let relations = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("reading the tables")?;
    for (name, kind) in relations {
        let mut table = Table::new(
            SCHEMA,
            &name,
            if kind == "view" {
                RelationKind::View
            } else {
                RelationKind::Table
            },
        );
        read_columns(&connection, &mut table)?;
        read_keys(&connection, &mut table)?;
        tables.add(table);
    }
    let mut list = tables.finish();
    resolve_implicit_targets(&mut list);
    Ok(list)
}

fn read_columns(connection: &Connection, table: &mut Table) -> Result<()> {
    let mut statement = connection.prepare(
        "SELECT name, type, \"notnull\", dflt_value, pk FROM pragma_table_info(?1) ORDER BY cid",
    )?;
    let mut keyed = Vec::new();
    let columns = statement.query_map([&table.name], |row| {
        Ok((
            Column {
                name: row.get(0)?,
                data_type: row.get(1)?,
                nullable: row.get::<_, i64>(2)? == 0,
                default: row.get(3)?,
                comment: None,
            },
            row.get::<_, i64>(4)?,
        ))
    })?;
    for column in columns {
        let (column, position) = column?;
        if position > 0 {
            keyed.push((position, column.name.clone()));
        }
        table.columns.push(column);
    }
    keyed.sort();
    table.primary_key = keyed.into_iter().map(|(_, name)| name).collect();
    Ok(())
}

fn read_keys(connection: &Connection, table: &mut Table) -> Result<()> {
    let mut statement = connection.prepare(
        "SELECT id, \"table\", \"from\", \"to\" FROM pragma_foreign_key_list(?1) ORDER BY id, seq",
    )?;
    let rows = statement.query_map([&table.name], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Option<String>>(3)?,
        ))
    })?;
    let mut last = None;
    for row in rows {
        let (id, target, from, to) = row?;
        if last != Some(id) {
            table.foreign_keys.push(ForeignKey {
                inferred: false,
                name: None,
                columns: Vec::new(),
                target_schema: SCHEMA.into(),
                target_table: target,
                target_columns: Vec::new(),
            });
            last = Some(id);
        }
        if let Some(key) = table.foreign_keys.last_mut() {
            key.columns.push(from);
            key.target_columns.extend(to);
        }
    }

    let mut indexes = connection.prepare(
        "SELECT name FROM pragma_index_list(?1) WHERE \"unique\" = 1 AND origin != 'pk'",
    )?;
    let names = indexes
        .query_map([&table.name], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut columns =
        connection.prepare("SELECT name FROM pragma_index_info(?1) ORDER BY seqno")?;
    for index in names {
        let key = columns
            .query_map([&index], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        table.unique.push(key);
    }
    Ok(())
}

/// A key that names no target column refers to the primary key of its target table.
fn resolve_implicit_targets(tables: &mut [Table]) {
    let keys: Vec<(String, Vec<String>)> = tables
        .iter()
        .map(|table| (table.name.clone(), table.primary_key.clone()))
        .collect();
    for table in tables.iter_mut() {
        for key in &mut table.foreign_keys {
            if key.target_columns.is_empty()
                && let Some((_, primary)) = keys
                    .iter()
                    .find(|(name, _)| name.eq_ignore_ascii_case(&key.target_table))
            {
                key.target_columns = primary.clone();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_tables_views_and_keys_of_a_file() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("shop.db");
        let connection = Connection::open(&file).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE customer (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE);
                 CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customer, note TEXT DEFAULT 'none');
                 CREATE TABLE line (order_id INTEGER, product TEXT, PRIMARY KEY (order_id, product), FOREIGN KEY (order_id) REFERENCES orders(id));
                 CREATE VIEW big_orders AS SELECT * FROM orders;",
            )
            .unwrap();
        drop(connection);

        let tables = super::tables(&file).unwrap();
        let names: Vec<&str> = tables.iter().map(|table| table.name.as_str()).collect();
        assert_eq!(names, ["big_orders", "customer", "line", "orders"]);
        let orders = tables.iter().find(|table| table.name == "orders").unwrap();
        assert_eq!(orders.primary_key, ["id"]);
        assert_eq!(orders.foreign_keys[0].columns, ["customer_id"]);
        assert_eq!(orders.foreign_keys[0].target_columns, ["id"]);
        assert_eq!(orders.columns[2].default.as_deref(), Some("'none'"));
        assert!(!orders.columns[1].nullable);
        let line = tables.iter().find(|table| table.name == "line").unwrap();
        assert_eq!(line.primary_key, ["order_id", "product"]);
        assert_eq!(
            tables
                .iter()
                .find(|table| table.name == "customer")
                .unwrap()
                .unique,
            [vec!["email".to_owned()]]
        );
        assert_eq!(tables[0].kind, RelationKind::View);
    }
}
