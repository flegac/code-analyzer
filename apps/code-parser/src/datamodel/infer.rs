//! The relations a database does not declare: many schemas (a Data Vault built by dbt, a warehouse) hold no foreign
//! key at all, but their columns are named after the keys they refer to. A column refers to another table when it
//! bears the name of a unique key of that table (`position_hk` → `hub_position`), with a role before it
//! (`from_position_hk`), or, for a key as generic as `id`, the name of the table before it (`customer_id` →
//! `customer(s).id`), and both have the same type. Among several tables holding such a key, the one whose name the key
//! is made of wins; a key unique in two tables goes from the one whose name says less of it to the other.

use super::{Column, DataModel, ForeignKey, RelationKind, Table};

/// The words of a key that say nothing of what it identifies.
const GENERIC: &[&str] = &["id", "hk", "pk", "sk", "key", "code", "uuid", "num", "no"];

fn words(name: &str) -> Vec<String> {
    name.to_ascii_lowercase()
        .split(['_', ' ', '-'])
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect()
}

/// The prefixes of the names of the satellites of a Data Vault (`sat_customer`, `lsat_order`...).
const SATELLITE_PREFIXES: &[&str] = &["sat_", "lsat_", "msat_", "esat_", "ma_sat_"];

/// Whether a table is named as a satellite of a Data Vault: it belongs to a hub or a link, so it refers to that one
/// through the key they share, and nothing ever refers to it, not even another satellite.
fn is_satellite(table: &Table) -> bool {
    let name = table.name.to_ascii_lowercase();
    SATELLITE_PREFIXES
        .iter()
        .any(|prefix| name.starts_with(prefix) && name.len() > prefix.len())
}

/// What a key names, `position_hk` → `[position]`; empty for `id`.
fn stem(key: &str) -> Vec<String> {
    words(key)
        .into_iter()
        .filter(|word| !GENERIC.contains(&word.as_str()))
        .collect()
}

/// How much of the name of a table the given words are, 0 to 1, plurals forgiven.
fn likeness(table: &str, named: &[String]) -> f64 {
    let own = words(table);
    if own.is_empty() {
        return 0.0;
    }
    let singular = |word: &str| word.trim_end_matches("es").trim_end_matches('s').to_owned();
    let shared = own
        .iter()
        .filter(|word| named.iter().any(|other| singular(other) == singular(word)))
        .count();
    shared as f64 / own.len() as f64
}

fn base_type(column: &Column) -> String {
    let lower = column.data_type.to_ascii_lowercase();
    lower
        .split('(')
        .next()
        .unwrap_or_default()
        .trim()
        .to_owned()
}

struct Key<'a> {
    table: &'a Table,
    column: &'a Column,
}

/// The single columns that identify a row of a table: its primary key, its unique constraints and indexes.
fn keys(table: &Table) -> Vec<&Column> {
    let single = |key: &Vec<String>| (key.len() == 1).then(|| key[0].clone());
    let names: Vec<String> = single(&table.primary_key)
        .into_iter()
        .chain(table.unique.iter().filter_map(single))
        .collect();
    table
        .columns
        .iter()
        .filter(|column| names.contains(&column.name))
        .collect()
}

/// How well `column` of `table` refers to `key`, `None` when it does not.
fn fit(table: &Table, column: &Column, key: &Key<'_>) -> Option<f64> {
    if std::ptr::eq(table, key.table) || base_type(column) != base_type(key.column) {
        return None;
    }
    let name = column.name.to_ascii_lowercase();
    let key_name = key.column.name.to_ascii_lowercase();
    let named = stem(&key_name);
    if named.is_empty() {
        // `customer_id` for the `id` of `customers`
        let prefix = name.strip_suffix(&format!("_{key_name}"))?;
        let score = likeness(&key.table.name, &words(prefix));
        return (score > 0.0).then_some(score + 1.0);
    }
    if name != key_name && !name.ends_with(&format!("_{key_name}")) {
        return None;
    }
    let score = likeness(&key.table.name, &named);
    // the identifier of a table refers to nothing, unless it is the very key of another table (a satellite of a
    // link): that key belongs to the table whose name it is made of
    // (the key of a satellite is that of its hub or link, whatever its name says of it)
    let own_key = !is_satellite(table) && keys(table).iter().any(|own| own.name == column.name);
    (!own_key || (name == key_name && likeness(&table.name, &named) < score)).then_some(score)
}

/// Of the tables a column fits equally well, the one the key comes from: a key that is also the key of a table that
/// refers to it (the `game_hk` of `sat_game`, which refers to `hub_game`) is not where a third table's `game_hk`
/// leads, but the table that key started from. With none left, or several, the column refers to nothing.
fn origin(model: &DataModel, tied: &[(usize, usize)]) -> Vec<(usize, usize)> {
    if tied.len() < 2 {
        return tied.to_vec();
    }
    // whether the key of a table is already told to come from another table: declared on it, or read from its name
    let refers = |target: usize, position: usize, other: usize, other_position: usize| -> bool {
        let (table, other_table) = (&model.tables[target], &model.tables[other]);
        let column = &table.columns[position];
        let declared = table.foreign_keys.iter().any(|key| {
            key.columns == [column.name.clone()]
                && key.target_table == other_table.name
                && key.target_schema == other_table.schema
        });
        declared
            || fit(
                table,
                column,
                &Key {
                    table: other_table,
                    column: &other_table.columns[other_position],
                },
            )
            .is_some()
    };
    tied.iter()
        .copied()
        .filter(|&(target, position)| {
            !tied
                .iter()
                .any(|&(other, other_position)| other != target && refers(target, position, other, other_position))
        })
        .collect()
}

/// Adds the foreign keys the names of the columns tell, for the columns of tables that have none declared on them.
pub fn infer_references(model: &mut DataModel) {
    let candidates: Vec<(usize, usize)> = model
        .tables
        .iter()
        .enumerate()
        .filter(|(_, table)| table.kind != RelationKind::View && !is_satellite(table))
        .flat_map(|(at, table)| {
            keys(table).into_iter().map(move |column| {
                (
                    at,
                    table
                        .columns
                        .iter()
                        .position(|own| own.name == column.name)
                        .unwrap(),
                )
            })
        })
        .collect();
    let mut found = Vec::new();
    for (at, table) in model.tables.iter().enumerate() {
        let declared: Vec<&String> = table
            .foreign_keys
            .iter()
            .flat_map(|key| &key.columns)
            .collect();
        for column in table
            .columns
            .iter()
            .filter(|column| !declared.contains(&&column.name))
        {
            let mut top = f64::NEG_INFINITY;
            let mut best: Vec<(usize, usize)> = Vec::new();
            for &(target, position) in &candidates {
                let key = Key {
                    table: &model.tables[target],
                    column: &model.tables[target].columns[position],
                };
                let Some(score) = fit(table, column, &key) else {
                    continue;
                };
                if (score - top).abs() < f64::EPSILON {
                    best.push((target, position));
                } else if score > top {
                    top = score;
                    best = vec![(target, position)];
                }
            }
            if let [(target, position)] = origin(model, &best)[..] {
                found.push((at, column.name.clone(), target, position));
            }
        }
    }
    for (at, column, target, position) in found {
        let (schema, name, key) = {
            let target = &model.tables[target];
            (
                target.schema.clone(),
                target.name.clone(),
                target.columns[position].name.clone(),
            )
        };
        model.tables[at].foreign_keys.push(ForeignKey {
            inferred: true,
            name: None,
            columns: vec![column],
            target_schema: schema,
            target_table: name,
            target_columns: vec![key],
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::datamodel::Engine;

    fn table(name: &str, columns: &[(&str, &str)], primary: &[&str], unique: &[&str]) -> Table {
        let mut table = Table::new("raw_vault", name, RelationKind::Table);
        table.columns = columns
            .iter()
            .map(|(name, data_type)| Column {
                name: (*name).into(),
                data_type: (*data_type).into(),
                nullable: true,
                default: None,
                comment: None,
            })
            .collect();
        table.primary_key = primary.iter().map(|name| (*name).to_owned()).collect();
        table.unique = unique.iter().map(|name| vec![(*name).to_owned()]).collect();
        table
    }

    fn references(model: &DataModel) -> Vec<String> {
        let mut found: Vec<String> = model
            .tables
            .iter()
            .flat_map(|table| {
                table.foreign_keys.iter().map(move |key| {
                    format!(
                        "{}.{} -> {}.{}",
                        table.name, key.columns[0], key.target_table, key.target_columns[0]
                    )
                })
            })
            .collect();
        found.sort();
        found
    }

    #[test]
    fn a_satellite_refers_to_a_hub_or_a_link_and_is_never_referred_to() {
        // nothing is declared: the two satellites of the game hold its key, `sat_game` as a unique key, and neither
        // leads to the other
        let mut model = DataModel {
            engine: Engine::Postgres,
            tables: vec![
                table(
                    "hub_game",
                    &[("game_hk", "bytea"), ("game_id", "text")],
                    &[],
                    &["game_hk", "game_id"],
                ),
                table(
                    "sat_game",
                    &[("game_hk", "bytea"), ("white", "text")],
                    &[],
                    &["game_hk"],
                ),
                table(
                    "sat_game_tech",
                    &[("game_hk", "bytea"), ("batch_id", "text")],
                    &[],
                    &[],
                ),
                table(
                    "lsat_game_player",
                    &[("game_player_hk", "bytea"), ("game_hk", "bytea")],
                    &[],
                    &[],
                ),
            ],
        };

        infer_references(&mut model);

        assert_eq!(
            references(&model),
            [
                "lsat_game_player.game_hk -> hub_game.game_hk",
                "sat_game.game_hk -> hub_game.game_hk",
                "sat_game_tech.game_hk -> hub_game.game_hk"
            ]
        );
    }

    #[test]
    fn a_satellite_of_a_satellite_key_goes_to_the_hub_the_key_comes_from() {
        // `sat_game` has the key of `hub_game` (declared as its foreign key), so the `game_hk` of `sat_game_tech` fits both
        // equally well by name: it leads to the hub, not to nothing
        let mut sat_game = table(
            "sat_game",
            &[("game_hk", "bytea"), ("white", "text")],
            &[],
            &["game_hk"],
        );
        sat_game.foreign_keys.push(ForeignKey {
            inferred: false,
            name: None,
            columns: vec!["game_hk".into()],
            target_schema: "raw_vault".into(),
            target_table: "hub_game".into(),
            target_columns: vec!["game_hk".into()],
        });
        let mut model = DataModel {
            engine: Engine::Postgres,
            tables: vec![
                table(
                    "hub_game",
                    &[("game_hk", "bytea"), ("game_id", "text")],
                    &[],
                    &["game_hk", "game_id"],
                ),
                sat_game,
                table(
                    "sat_game_tech",
                    &[("game_hk", "bytea"), ("batch_id", "text")],
                    &[],
                    &[],
                ),
            ],
        };

        infer_references(&mut model);

        assert_eq!(
            references(&model),
            [
                "sat_game.game_hk -> hub_game.game_hk",
                "sat_game_tech.game_hk -> hub_game.game_hk"
            ]
        );
    }

    #[test]
    fn finds_the_links_of_a_data_vault_from_the_names_of_its_keys() {
        let mut model = DataModel {
            engine: Engine::Postgres,
            tables: vec![
                table(
                    "hub_position",
                    &[("position_hk", "text"), ("epd", "text")],
                    &[],
                    &["position_hk", "epd"],
                ),
                table("hub_source", &[("source_hk", "text")], &[], &["source_hk"]),
                table(
                    "link_transition",
                    &[
                        ("transition_hk", "text"),
                        ("from_position_hk", "text"),
                        ("to_position_hk", "text"),
                        ("uci", "text"),
                    ],
                    &[],
                    &["transition_hk"],
                ),
                table(
                    "link_opening_position",
                    &[("opening_position_hk", "text"), ("position_hk", "text")],
                    &[],
                    &["opening_position_hk"],
                ),
                table(
                    "sat_transition_quality",
                    &[("transition_hk", "text"), ("win_pct_loss", "real")],
                    &[],
                    &["transition_hk"],
                ),
                table(
                    "sat_position_eval",
                    &[
                        ("eval_hk", "text"),
                        ("position_hk", "text"),
                        ("source_hk", "text"),
                        ("load_dts", "timestamp"),
                    ],
                    &[],
                    &[],
                ),
            ],
        };

        infer_references(&mut model);

        assert_eq!(
            references(&model),
            [
                "link_opening_position.position_hk -> hub_position.position_hk",
                "link_transition.from_position_hk -> hub_position.position_hk",
                "link_transition.to_position_hk -> hub_position.position_hk",
                "sat_position_eval.position_hk -> hub_position.position_hk",
                "sat_position_eval.source_hk -> hub_source.source_hk",
                "sat_transition_quality.transition_hk -> link_transition.transition_hk",
            ]
        );
        assert!(
            model
                .tables
                .iter()
                .flat_map(|table| &table.foreign_keys)
                .all(|key| key.inferred)
        );
    }

    #[test]
    fn reads_a_generic_key_through_the_name_of_its_table_and_keeps_the_declared_ones() {
        let mut orders = table(
            "orders",
            &[
                ("id", "integer"),
                ("customer_id", "integer"),
                ("product_id", "bigint"),
                ("status_id", "integer"),
            ],
            &["id"],
            &[],
        );
        orders.foreign_keys.push(ForeignKey {
            inferred: false,
            name: Some("declared".into()),
            columns: vec!["product_id".into()],
            target_schema: "raw_vault".into(),
            target_table: "products".into(),
            target_columns: vec!["id".into()],
        });
        let mut model = DataModel {
            engine: Engine::Postgres,
            tables: vec![
                table("customers", &[("id", "integer")], &["id"], &[]),
                table("products", &[("id", "integer")], &["id"], &[]),
                orders,
            ],
        };

        infer_references(&mut model);

        assert_eq!(
            references(&model),
            [
                "orders.customer_id -> customers.id",
                "orders.product_id -> products.id"
            ]
        );
    }
}
