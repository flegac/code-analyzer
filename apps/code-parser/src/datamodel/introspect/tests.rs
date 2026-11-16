use sqlx::{Connection, Executor, MySqlConnection, PgConnection};

use super::*;
use crate::datamodel::RelationKind;

const SCHEMA_SCRIPT: &[&str] = &[
    "CREATE TABLE ca_customer (id INT PRIMARY KEY, email VARCHAR(80) NOT NULL UNIQUE)",
    "CREATE TABLE ca_orders (id INT PRIMARY KEY, customer_id INT NOT NULL, note VARCHAR(20) DEFAULT 'none', \
     FOREIGN KEY (customer_id) REFERENCES ca_customer (id))",
    "CREATE TABLE ca_line (order_id INT, sku VARCHAR(20), qty INT, PRIMARY KEY (order_id, sku), \
     FOREIGN KEY (order_id) REFERENCES ca_orders (id))",
    "CREATE VIEW ca_big AS SELECT * FROM ca_orders",
    "CREATE TABLE ca_hub (ca_hk VARCHAR(32) NOT NULL, epd VARCHAR(20))",
    "CREATE UNIQUE INDEX ca_hub_hk ON ca_hub (ca_hk)",
];
const DROP_SCRIPT: &[&str] = &[
    "DROP TABLE IF EXISTS ca_hub",
    "DROP VIEW IF EXISTS ca_big",
    "DROP TABLE IF EXISTS ca_line",
    "DROP TABLE IF EXISTS ca_orders",
    "DROP TABLE IF EXISTS ca_customer",
];

fn run(address: &str, statements: &[&str]) {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(async {
            if address.starts_with("postgres") {
                let mut connection = PgConnection::connect(address).await.unwrap();
                for statement in statements {
                    connection
                        .execute(sqlx::AssertSqlSafe(*statement))
                        .await
                        .unwrap();
                }
            } else {
                let mut connection = MySqlConnection::connect(address).await.unwrap();
                for statement in statements {
                    connection
                        .execute(sqlx::AssertSqlSafe(*statement))
                        .await
                        .unwrap();
                }
            }
        });
}

fn check(variable: &str) {
    let Ok(address) = std::env::var(variable) else {
        return;
    };
    run(&address, DROP_SCRIPT);
    run(&address, SCHEMA_SCRIPT);
    let model = introspect(&DatabaseUri::parse(&address, None, None).unwrap());
    run(&address, DROP_SCRIPT);
    let model = model.unwrap();

    let table = |name: &str| {
        model
            .tables
            .iter()
            .find(|table| table.name == name)
            .unwrap_or_else(|| panic!("{name} in {variable}"))
    };
    assert_eq!(table("ca_customer").primary_key, ["id"]);
    assert_eq!(table("ca_customer").unique, [vec!["email".to_owned()]]);
    let orders = table("ca_orders");
    assert_eq!(
        orders
            .columns
            .iter()
            .map(|column| column.name.as_str())
            .collect::<Vec<_>>(),
        ["id", "customer_id", "note"]
    );
    assert!(!orders.columns[1].nullable && orders.columns[2].nullable);
    assert!(
        orders.columns[2]
            .default
            .as_deref()
            .is_some_and(|default| default.contains("none"))
    );
    assert_eq!(orders.foreign_keys[0].columns, ["customer_id"]);
    assert_eq!(
        (
            orders.foreign_keys[0].target_table.as_str(),
            orders.foreign_keys[0].target_columns.as_slice()
        ),
        ("ca_customer", ["id".to_owned()].as_slice())
    );
    assert_eq!(table("ca_line").primary_key, ["order_id", "sku"]);
    assert_eq!(table("ca_big").kind, RelationKind::View);
    assert_eq!(table("ca_hub").unique, [vec!["ca_hk".to_owned()]]);
}

#[test]
fn reads_a_postgres_database() {
    check("TEST_POSTGRES_URI");
}

#[test]
fn reads_a_mysql_database() {
    check("TEST_MYSQL_URI");
}
