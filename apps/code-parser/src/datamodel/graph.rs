//! A data model as a graph: schemas holding tables and views, which hold their columns, and the columns of every
//! foreign key linked to the columns they refer to.

use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

use super::{DataModel, RelationKind, Table};
use crate::graph::{
    AttrValue, CodeGraph, Confidence, EdgeKind, FORMAT_REVISION, Generator, GraphBuilder, Meta,
    Node, NodeKind, Origin, View, rfc3339_utc,
    vault::{Config, classify_with},
};

/// The domain of the graph of a data model, in its `meta`.
pub const DOMAIN: &str = "database";

/// A name made fit for the ids, which cut at dots, colons and slashes.
fn token(name: &str) -> String {
    name.chars()
        .map(|c| if matches!(c, '.' | ':' | '/') { '_' } else { c })
        .collect()
}

fn schema_id(schema: &str) -> String {
    token(schema)
}

fn table_id(schema: &str, table: &str) -> String {
    format!("{}::{}", token(schema), token(table))
}

fn column_id(schema: &str, table: &str, column: &str) -> String {
    format!("{}/{}", table_id(schema, table), token(column))
}

fn text(value: &str) -> AttrValue {
    AttrValue::Text(value.to_owned())
}

fn node(
    id: String,
    kind: NodeKind,
    name: &str,
    parent: Option<String>,
    attrs: BTreeMap<String, AttrValue>,
) -> Node {
    Node {
        id,
        kind,
        name: name.to_owned(),
        parent,
        origin: Origin::Internal,
        loc: None,
        attrs,
    }
}

/// The graph of `model`, named `name`, read from `address` (without its password), with the shipped vault patterns.
pub fn to_graph(model: &DataModel, name: &str, address: &str) -> CodeGraph {
    to_graph_with(model, name, address, &Config::default())
}

/// The same, with the vault patterns chosen by the server.
pub fn to_graph_with(model: &DataModel, name: &str, address: &str, config: &Config) -> CodeGraph {
    let mut builder = GraphBuilder::default();
    for table in &model.tables {
        let schema = schema_id(&table.schema);
        if !builder.has_node(&schema) {
            builder.add_node(node(
                schema.clone(),
                NodeKind::Schema,
                &table.schema,
                None,
                BTreeMap::new(),
            ));
        }
        add_table(&mut builder, table, config);
        builder.add_edge(
            &schema,
            &table_id(&table.schema, &table.name),
            EdgeKind::Contains,
            Confidence::Exact,
        );
    }
    for table in &model.tables {
        for key in &table.foreign_keys {
            let targets = if key.target_columns.len() == key.columns.len() {
                key.target_columns.clone()
            } else {
                model
                    .table(&key.target_schema, &key.target_table)
                    .map(|target| target.primary_key.clone())
                    .unwrap_or_default()
            };
            let confidence = if key.inferred {
                Confidence::Heuristic
            } else {
                Confidence::Exact
            };
            for (column, target) in key.columns.iter().zip(&targets) {
                builder.add_edge(
                    &column_id(&table.schema, &table.name, column),
                    &column_id(&key.target_schema, &key.target_table, target),
                    EdgeKind::References,
                    confidence,
                );
            }
        }
    }
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs());
    let mut graph = builder.finish(Meta {
        name: name.to_owned(),
        languages: vec![model.engine.name().to_owned()],
        root: address.to_owned(),
        generator: Generator {
            name: env!("CARGO_PKG_NAME").to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
        },
        generated_at: rfc3339_utc(seconds),
        revision: None,
        format: FORMAT_REVISION,
        domain: Some(DOMAIN.to_owned()),
    });
    graph.views = vec![View {
        name: "relations".into(),
        node_kinds: vec![
            NodeKind::Schema,
            NodeKind::Table,
            NodeKind::View,
            NodeKind::Column,
        ],
        edge_kinds: vec![EdgeKind::Contains, EdgeKind::References],
    }];
    graph
}

fn add_table(builder: &mut GraphBuilder, table: &Table, config: &Config) {
    let id = table_id(&table.schema, &table.name);
    let (kind, _stem, layer, source) = classify_with(config, &table.schema, &table.name);
    let mut attrs = BTreeMap::from([
        ("relation".to_owned(), text(table.kind.label())),
        ("vault".to_owned(), text(kind.as_str())),
        ("vaultLayer".to_owned(), text(layer.as_str())),
        ("vaultConfidence".to_owned(), text(source.as_str())),
    ]);
    if let Some(comment) = &table.comment {
        attrs.insert("comment".into(), text(comment));
    }
    if let Some(rows) = table.rows {
        attrs.insert(
            "rows".into(),
            AttrValue::Number(u32::try_from(rows).unwrap_or(u32::MAX)),
        );
    }
    let kind = if table.kind == RelationKind::Table || table.kind == RelationKind::ForeignTable {
        NodeKind::Table
    } else {
        NodeKind::View
    };
    builder.add_node(node(
        id.clone(),
        kind,
        &table.name,
        Some(schema_id(&table.schema)),
        attrs,
    ));

    let referring: Vec<(&String, bool)> = table
        .foreign_keys
        .iter()
        .flat_map(|key| key.columns.iter().map(|column| (column, key.inferred)))
        .collect();
    for (position, column) in table.columns.iter().enumerate() {
        let mut attrs = BTreeMap::from([
            ("type".to_owned(), text(&column.data_type)),
            ("nullable".to_owned(), AttrValue::Bool(column.nullable)),
            (
                "position".to_owned(),
                AttrValue::Number(u32::try_from(position + 1).unwrap_or(u32::MAX)),
            ),
        ]);
        if table.primary_key.contains(&column.name) {
            attrs.insert("primaryKey".into(), AttrValue::Bool(true));
        }
        let keys: Vec<bool> = referring
            .iter()
            .filter(|(name, _)| **name == column.name)
            .map(|(_, inferred)| *inferred)
            .collect();
        if !keys.is_empty() {
            attrs.insert("foreignKey".into(), AttrValue::Bool(true));
        }
        if !keys.is_empty() && keys.iter().all(|inferred| *inferred) {
            attrs.insert("inferredKey".into(), AttrValue::Bool(true));
        }
        if table
            .unique
            .iter()
            .any(|key| key == std::slice::from_ref(&column.name))
        {
            attrs.insert("unique".into(), AttrValue::Bool(true));
        }
        for (key, value) in [("default", &column.default), ("comment", &column.comment)] {
            if let Some(value) = value {
                attrs.insert(key.into(), text(value));
            }
        }
        let column_node = column_id(&table.schema, &table.name, &column.name);
        builder.add_node(node(
            column_node.clone(),
            NodeKind::Column,
            &column.name,
            Some(id.clone()),
            attrs,
        ));
        builder.add_edge(&id, &column_node, EdgeKind::Contains, Confidence::Exact);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::datamodel::{Column, Engine, ForeignKey};

    fn column(name: &str) -> Column {
        Column {
            name: name.into(),
            data_type: "integer".into(),
            nullable: false,
            default: None,
            comment: None,
        }
    }

    #[test]
    fn links_the_columns_of_a_foreign_key_to_those_they_refer_to() {
        let mut customer = Table::new("public", "customer", RelationKind::Table);
        customer.columns = vec![column("id")];
        customer.primary_key = vec!["id".into()];
        let mut order = Table::new("public", "order", RelationKind::Table);
        order.columns = vec![column("id"), column("customer_id")];
        order.foreign_keys = vec![ForeignKey {
            inferred: false,
            name: None,
            columns: vec!["customer_id".into()],
            target_schema: "public".into(),
            target_table: "customer".into(),
            target_columns: Vec::new(),
        }];
        let model = DataModel {
            engine: Engine::Postgres,
            tables: vec![customer, order],
        };

        let graph = to_graph(&model, "shop", "postgres://shop@db/shop");

        assert_eq!(graph.meta.domain.as_deref(), Some(DOMAIN));
        let reference = graph
            .edges
            .iter()
            .find(|edge| edge.kind == EdgeKind::References)
            .unwrap();
        assert_eq!(
            (reference.source.as_str(), reference.target.as_str()),
            ("public::order/customer_id", "public::customer/id")
        );
        let id = graph
            .nodes
            .iter()
            .find(|node| node.id == "public::customer/id")
            .unwrap();
        assert_eq!(id.attrs.get("primaryKey"), Some(&AttrValue::Bool(true)));
        assert_eq!(
            graph
                .nodes
                .iter()
                .filter(|node| node.kind == NodeKind::Schema)
                .count(),
            1
        );
    }

    #[test]
    fn uses_the_vault_patterns_it_is_given() {
        let mut config = Config::default();
        config.prefixes.hub = vec!["entity_".into()];
        config.layers.raw_vault = vec!["rv".into()];
        let model = DataModel {
            engine: Engine::Postgres,
            tables: vec![
                Table::new("rv", "entity_customer", RelationKind::Table),
                Table::new("public", "hub_customer", RelationKind::Table),
            ],
        };

        let graph = to_graph_with(&model, "shop", "postgres://shop@db/shop", &config);
        let attrs = |name: &str| {
            &graph
                .nodes
                .iter()
                .find(|node| node.name == name)
                .unwrap()
                .attrs
        };
        assert_eq!(attrs("entity_customer").get("vault"), Some(&text("hub")));
        assert_eq!(
            attrs("entity_customer").get("vaultLayer"),
            Some(&text("Raw Vault"))
        );
        // the shipped prefix is no longer used when the server chose another one
        assert_eq!(attrs("hub_customer").get("vault"), Some(&text("other")));
    }

    #[test]
    fn writes_what_each_table_is_and_where_it_stands() {
        let model = DataModel {
            engine: Engine::Postgres,
            tables: vec![
                Table::new("rv", "hub_customer", RelationKind::Table),
                Table::new("public", "pit_customer", RelationKind::Table),
                Table::new("public", "calendar", RelationKind::Table),
            ],
        };

        let graph = to_graph(&model, "shop", "postgres://shop@db/shop");
        let attrs = |name: &str| {
            &graph
                .nodes
                .iter()
                .find(|node| node.name == name)
                .unwrap()
                .attrs
        };

        assert_eq!(attrs("hub_customer").get("vault"), Some(&text("hub")));
        assert_eq!(
            attrs("hub_customer").get("vaultLayer"),
            Some(&text("Raw Vault"))
        );
        assert_eq!(
            attrs("hub_customer").get("vaultConfidence"),
            Some(&text("schema"))
        );
        assert_eq!(attrs("pit_customer").get("vault"), Some(&text("pit")));
        assert_eq!(
            attrs("pit_customer").get("vaultLayer"),
            Some(&text("Raw Vault"))
        );
        assert_eq!(
            attrs("pit_customer").get("vaultConfidence"),
            Some(&text("default"))
        );
        assert_eq!(attrs("calendar").get("vault"), Some(&text("other")));
        assert_eq!(attrs("calendar").get("vaultLayer"), Some(&text("Other")));
        assert_eq!(
            attrs("calendar").get("vaultConfidence"),
            Some(&text("default"))
        );
    }
}
