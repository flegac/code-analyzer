//! MySQL and MariaDB: `information_schema`, for the database of the address, or every database but the system ones.

use std::time::Duration;

use anyhow::{Context, Result};
use sqlx::mysql::MySqlConnectOptions;
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, MySql, Row};

use super::Tables;
use crate::datamodel::{Column, DatabaseUri, ForeignKey, RelationKind, Table};

const SYSTEM_SCHEMAS: &str = "('mysql', 'information_schema', 'performance_schema', 'sys')";

/// The text of a column of `information_schema`, whatever collation the server gives it.
fn text(column: &str) -> String {
    format!("CONVERT({column} USING utf8mb4)")
}

pub(super) async fn tables(uri: &DatabaseUri, timeout: Duration) -> Result<Vec<Table>> {
    let options: MySqlConnectOptions = uri
        .connection()
        .parse()
        .context("reading the MySQL address")?;
    let mut connection = tokio::time::timeout(timeout, options.connect())
        .await
        .context("MySQL did not answer")?
        .context("connecting to MySQL")?;
    let database = uri.database();
    let within = |schema: &str| match &database {
        Some(_) => format!("{schema} = ?"),
        None => format!("{schema} NOT IN {SYSTEM_SCHEMAS}"),
    };
    let mut tables = Tables::default();

    let query = format!(
        "SELECT {} AS schema_name, {} AS table_name, {} AS table_type, {} AS comment_text, TABLE_ROWS AS row_estimate \
         FROM information_schema.TABLES WHERE {} ORDER BY 1, 2",
        text("TABLE_SCHEMA"),
        text("TABLE_NAME"),
        text("TABLE_TYPE"),
        text("TABLE_COMMENT"),
        within("TABLE_SCHEMA"),
    );
    for row in bound(query, &database)
        .fetch_all(&mut connection)
        .await
        .context("reading the tables")?
    {
        let kind = match row.try_get::<String, _>("table_type")?.as_str() {
            "VIEW" | "SYSTEM VIEW" => RelationKind::View,
            _ => RelationKind::Table,
        };
        let mut table = Table::new(
            row.try_get::<String, _>("schema_name")?,
            row.try_get::<String, _>("table_name")?,
            kind,
        );
        table.comment = row
            .try_get::<Option<String>, _>("comment_text")?
            .filter(|comment| !comment.is_empty());
        table.rows = row.try_get("row_estimate")?;
        tables.add(table);
    }

    let query = format!(
        "SELECT {} AS schema_name, {} AS table_name, {} AS column_name, {} AS data_type, IS_NULLABLE = 'YES' AS nullable, \
                {} AS default_value, {} AS comment_text \
         FROM information_schema.COLUMNS WHERE {} ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION",
        text("TABLE_SCHEMA"),
        text("TABLE_NAME"),
        text("COLUMN_NAME"),
        text("COLUMN_TYPE"),
        text("COLUMN_DEFAULT"),
        text("COLUMN_COMMENT"),
        within("TABLE_SCHEMA"),
    );
    for row in bound(query, &database)
        .fetch_all(&mut connection)
        .await
        .context("reading the columns")?
    {
        let Some(table) = tables.get(
            &row.try_get::<String, _>("schema_name")?,
            &row.try_get::<String, _>("table_name")?,
        ) else {
            continue;
        };
        table.columns.push(Column {
            name: row.try_get("column_name")?,
            data_type: row.try_get("data_type")?,
            nullable: row.try_get::<i64, _>("nullable")? != 0,
            default: row.try_get("default_value")?,
            comment: row
                .try_get::<Option<String>, _>("comment_text")?
                .filter(|comment| !comment.is_empty()),
        });
    }

    let query = format!(
        "SELECT {} AS schema_name, {} AS table_name, {} AS constraint_name, {} AS constraint_type, {} AS column_name, \
                {} AS target_schema, {} AS target_table, {} AS target_column \
         FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.TABLE_CONSTRAINTS t \
           ON t.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND t.TABLE_NAME = k.TABLE_NAME AND t.CONSTRAINT_NAME = k.CONSTRAINT_NAME \
         WHERE {} AND t.CONSTRAINT_TYPE IN ('PRIMARY KEY', 'FOREIGN KEY') \
         ORDER BY k.TABLE_SCHEMA, k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION",
        text("k.TABLE_SCHEMA"),
        text("k.TABLE_NAME"),
        text("k.CONSTRAINT_NAME"),
        text("t.CONSTRAINT_TYPE"),
        text("k.COLUMN_NAME"),
        text("k.REFERENCED_TABLE_SCHEMA"),
        text("k.REFERENCED_TABLE_NAME"),
        text("k.REFERENCED_COLUMN_NAME"),
        within("k.TABLE_SCHEMA"),
    );
    let mut current: Option<(String, String, String)> = None;
    for row in bound(query, &database)
        .fetch_all(&mut connection)
        .await
        .context("reading the keys")?
    {
        let (schema, name, constraint): (String, String, String) = (
            row.try_get("schema_name")?,
            row.try_get("table_name")?,
            row.try_get("constraint_name")?,
        );
        let column: String = row.try_get("column_name")?;
        let fresh = current.as_ref() != Some(&(schema.clone(), name.clone(), constraint.clone()));
        current = Some((schema.clone(), name.clone(), constraint.clone()));
        let Some(table) = tables.get(&schema, &name) else {
            continue;
        };
        match row.try_get::<String, _>("constraint_type")?.as_str() {
            "PRIMARY KEY" => table.primary_key.push(column),
            _ => {
                let target_column: Option<String> = row.try_get("target_column")?;
                if fresh {
                    table.foreign_keys.push(ForeignKey {
                        inferred: false,
                        name: Some(constraint),
                        columns: Vec::new(),
                        target_schema: row
                            .try_get::<Option<String>, _>("target_schema")?
                            .unwrap_or_default(),
                        target_table: row
                            .try_get::<Option<String>, _>("target_table")?
                            .unwrap_or_default(),
                        target_columns: Vec::new(),
                    });
                }
                if let Some(key) = table.foreign_keys.last_mut() {
                    key.columns.push(column);
                    key.target_columns.extend(target_column);
                }
            }
        }
    }

    // every unique index, a unique constraint being one
    let query = format!(
        "SELECT {} AS schema_name, {} AS table_name, {} AS index_name, {} AS column_name \
         FROM information_schema.STATISTICS WHERE NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY' AND {} \
         ORDER BY TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX",
        text("TABLE_SCHEMA"),
        text("TABLE_NAME"),
        text("INDEX_NAME"),
        text("COLUMN_NAME"),
        within("TABLE_SCHEMA"),
    );
    let mut indexes: Vec<((String, String, String), Vec<String>)> = Vec::new();
    for row in bound(query, &database)
        .fetch_all(&mut connection)
        .await
        .context("reading the unique indexes")?
    {
        let index = (
            row.try_get("schema_name")?,
            row.try_get("table_name")?,
            row.try_get("index_name")?,
        );
        let column: String = row.try_get("column_name")?;
        match indexes.last_mut() {
            Some((last, columns)) if *last == index => columns.push(column),
            _ => indexes.push((index, vec![column])),
        }
    }
    for ((schema, name, _), columns) in indexes {
        if let Some(table) = tables.get(&schema, &name) {
            table.add_unique(columns);
        }
    }
    connection.close().await.ok();
    Ok(tables.finish())
}

/// The query, given the database of the address when it names one: the queries are made of constants only.
fn bound(
    query: String,
    database: &Option<String>,
) -> sqlx::query::Query<'static, MySql, sqlx::mysql::MySqlArguments> {
    let query = sqlx::query(AssertSqlSafe(query));
    match database {
        Some(name) => query.bind(name.clone()),
        None => query,
    }
}
