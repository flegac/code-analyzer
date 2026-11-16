//! PostgreSQL: its own catalogue (`pg_catalog`), which knows views, materialized views, comments and estimates.

use std::time::Duration;

use anyhow::{Context, Result};
use sqlx::postgres::{PgConnectOptions, PgConnection};
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, Row};

use super::Tables;
use crate::datamodel::{Column, DatabaseUri, ForeignKey, RelationKind, Table};

const OWN_SCHEMAS: &str = "n.nspname NOT IN ('pg_catalog', 'information_schema') \
     AND n.nspname NOT LIKE 'pg\\_toast%' AND n.nspname NOT LIKE 'pg\\_temp%'";
const RELATIONS: &str = "c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition";

pub(super) async fn tables(uri: &DatabaseUri, timeout: Duration) -> Result<Vec<Table>> {
    let options: PgConnectOptions = uri
        .connection()
        .parse()
        .context("reading the PostgreSQL address")?;
    let mut connection =
        tokio::time::timeout(timeout, options.application_name("code-analyzer").connect())
            .await
            .context("PostgreSQL did not answer")?
            .context("connecting to PostgreSQL")?;
    let mut tables = Tables::default();
    relations(&mut connection, &mut tables).await?;
    columns(&mut connection, &mut tables).await?;
    constraints(&mut connection, &mut tables).await?;
    unique_indexes(&mut connection, &mut tables).await?;
    connection.close().await.ok();
    Ok(tables.finish())
}

async fn relations(connection: &mut PgConnection, tables: &mut Tables) -> Result<()> {
    let query = format!(
        "SELECT n.nspname::text AS schema_name, c.relname::text AS table_name, c.relkind::text AS relation_kind, \
                obj_description(c.oid, 'pg_class') AS comment_text, \
                CASE WHEN c.reltuples >= 0 THEN c.reltuples::bigint END AS row_estimate \
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
         WHERE {RELATIONS} AND {OWN_SCHEMAS} ORDER BY 1, 2"
    );
    for row in sqlx::query(AssertSqlSafe(query))
        .fetch_all(&mut *connection)
        .await
        .context("reading the tables")?
    {
        let kind = match row.try_get::<String, _>("relation_kind")?.as_str() {
            "v" => RelationKind::View,
            "m" => RelationKind::MaterializedView,
            "f" => RelationKind::ForeignTable,
            _ => RelationKind::Table,
        };
        let mut table = Table::new(
            row.try_get::<String, _>("schema_name")?,
            row.try_get::<String, _>("table_name")?,
            kind,
        );
        table.comment = row.try_get("comment_text")?;
        table.rows = row
            .try_get::<Option<i64>, _>("row_estimate")?
            .and_then(|rows| u64::try_from(rows).ok());
        tables.add(table);
    }
    Ok(())
}

async fn columns(connection: &mut PgConnection, tables: &mut Tables) -> Result<()> {
    let query = format!(
        "SELECT n.nspname::text AS schema_name, c.relname::text AS table_name, a.attname::text AS column_name, \
                format_type(a.atttypid, a.atttypmod) AS data_type, NOT a.attnotnull AS nullable, \
                pg_get_expr(d.adbin, d.adrelid) AS default_value, col_description(c.oid, a.attnum) AS comment_text \
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace \
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum \
         WHERE a.attnum > 0 AND NOT a.attisdropped AND {RELATIONS} AND {OWN_SCHEMAS} \
         ORDER BY n.nspname, c.relname, a.attnum"
    );
    for row in sqlx::query(AssertSqlSafe(query))
        .fetch_all(&mut *connection)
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
            nullable: row.try_get("nullable")?,
            default: row.try_get("default_value")?,
            comment: row.try_get("comment_text")?,
        });
    }
    Ok(())
}

async fn constraints(connection: &mut PgConnection, tables: &mut Tables) -> Result<()> {
    let names = |keys: &str, relation: &str| {
        format!(
            "ARRAY(SELECT a.attname::text FROM unnest(con.{keys}) WITH ORDINALITY k(number, position) \
                   JOIN pg_attribute a ON a.attrelid = con.{relation} AND a.attnum = k.number ORDER BY k.position)"
        )
    };
    let query = format!(
        "SELECT n.nspname::text AS schema_name, c.relname::text AS table_name, con.conname::text AS constraint_name, \
                con.contype::text AS constraint_kind, {} AS columns, \
                fn.nspname::text AS target_schema, fc.relname::text AS target_table, {} AS target_columns \
         FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace \
         LEFT JOIN pg_class fc ON fc.oid = con.confrelid LEFT JOIN pg_namespace fn ON fn.oid = fc.relnamespace \
         WHERE con.contype IN ('p', 'u', 'f') AND {OWN_SCHEMAS} ORDER BY 1, 2, 3",
        names("conkey", "conrelid"),
        names("confkey", "confrelid"),
    );
    for row in sqlx::query(AssertSqlSafe(query))
        .fetch_all(&mut *connection)
        .await
        .context("reading the keys")?
    {
        let Some(table) = tables.get(
            &row.try_get::<String, _>("schema_name")?,
            &row.try_get::<String, _>("table_name")?,
        ) else {
            continue;
        };
        let columns: Vec<String> = row.try_get("columns")?;
        match row.try_get::<String, _>("constraint_kind")?.as_str() {
            "p" => table.primary_key = columns,
            "u" => table.add_unique(columns),
            _ => table.foreign_keys.push(ForeignKey {
                inferred: false,
                name: Some(row.try_get("constraint_name")?),
                columns,
                target_schema: row
                    .try_get::<Option<String>, _>("target_schema")?
                    .unwrap_or_default(),
                target_table: row
                    .try_get::<Option<String>, _>("target_table")?
                    .unwrap_or_default(),
                target_columns: row.try_get("target_columns")?,
            }),
        }
    }
    Ok(())
}

/// The unique indexes made apart from any constraint (dbt, a Data Vault): a key all the same.
async fn unique_indexes(connection: &mut PgConnection, tables: &mut Tables) -> Result<()> {
    let query = format!(
        "SELECT n.nspname::text AS schema_name, c.relname::text AS table_name, \
                ARRAY(SELECT a.attname::text FROM unnest(i.indkey::int2[]) WITH ORDINALITY k(number, position) \
                      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.number ORDER BY k.position) AS columns \
         FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace \
         WHERE i.indisunique AND NOT i.indisprimary AND i.indexprs IS NULL AND i.indpred IS NULL AND {OWN_SCHEMAS} \
         ORDER BY 1, 2"
    );
    for row in sqlx::query(AssertSqlSafe(query))
        .fetch_all(&mut *connection)
        .await
        .context("reading the unique indexes")?
    {
        if let Some(table) = tables.get(
            &row.try_get::<String, _>("schema_name")?,
            &row.try_get::<String, _>("table_name")?,
        ) {
            table.add_unique(row.try_get("columns")?);
        }
    }
    Ok(())
}
