//! A Data Vault: the hubs, links and satellites of a data model, told by the prefixes of the names of their tables, and
//! the ways its design goes against the method (Data Vault 2.0): a satellite describes one hub or one link, a link joins
//! hubs, a hub holds a business key and nothing else, the vault keeps history and depends on nothing downstream.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use super::{involved, listed};
use crate::audit::context::Context;
use crate::audit::engine::{Findings, FnRule, Rule};
use crate::audit::report::AppliesTo;
use crate::graph::{AttrValue, Confidence, EdgeKind, NodeKind};

/// Names given in a sentence.
const NAMES: usize = 5;
/// A finding read from references the database does not declare (guessed from the names of the columns) weighs this
/// share of one it declares: the design is judged on a guess.
const GUESSED: f64 = 0.85;

pub fn rules() -> Vec<Box<dyn Rule>> {
    let list = vec![
        FnRule {
            code: "DV001",
            title: "Satellite of several parents",
            summary: "A satellite refers to more than one hub or link.",
            why: "A satellite describes one hub or one link, keyed by its hash key and the load date. Keys of several parents held together are a relationship: a link not modelled, whose history the satellite mixes with the descriptions.",
            weight: "0.8 (0.68 when the references are read from the names of the columns).",
            needs: "Tables named with the prefixes of a Data Vault (hub_, link_, sat_...) and their references.",
            fix: "Model the relationship as a link between the hubs (or the hub and the hub of the link) and hang the satellite on that link; or split the satellite, one per parent.",
            ignore: "A satellite that only copies the key of another parent as plain data, not as a reference.",
            applies_to: AppliesTo::Both,
            run: several_parents,
        },
        FnRule {
            code: "DV002",
            title: "Satellite without parent",
            summary: "A satellite refers to no hub and no link.",
            why: "A satellite is the history of the descriptions of a hub or a link: without one, nothing tells what its rows describe.",
            weight: "0.6; 0.3 when a hub or a link has the name of the satellite (sat_customer goes with hub_customer).",
            needs: "Tables named with the prefixes of a Data Vault and their references.",
            fix: "Give the satellite the hash key of its hub or link, declared as a foreign key.",
            ignore: "A table named sat_ that is no satellite.",
            applies_to: AppliesTo::Nodes,
            run: without_parent,
        },
        FnRule {
            code: "DV003",
            title: "Link joining fewer than two hubs",
            summary: "A link holds the key of one hub, or of none.",
            why: "A link is a relationship between business keys: with a single hub it relates nothing, and the data it holds belongs to a satellite of that hub.",
            weight: "One hub 0.6, none 0.7.",
            needs: "Tables named with the prefixes of a Data Vault and their references.",
            fix: "Add the keys of the other hubs of the relationship, or turn the link into a satellite of its hub.",
            ignore: "A link whose other keys are not declared nor named after their hubs.",
            applies_to: AppliesTo::Nodes,
            run: too_few_hubs,
        },
        FnRule {
            code: "DV004",
            title: "Link on a link",
            summary: "A link refers to another link.",
            why: "Links joined to links make chains that are hard to load and to query, and change whenever one of them does: a link should join hubs.",
            weight: "0.4 for each link referred to.",
            needs: "Tables named with the prefixes of a Data Vault and their references.",
            fix: "Join the hubs of the other link directly in this one.",
            ignore: "A link of the business vault deliberately built on the raw vault.",
            applies_to: AppliesTo::Both,
            run: link_on_link,
        },
        FnRule {
            code: "DV005",
            title: "Hub with references",
            summary: "A hub refers to another table of the vault.",
            why: "A hub holds a business key and nothing else: a relationship between keys belongs in a link, a description in a satellite. A hub with references changes whenever the relationship does.",
            weight: "0.7 (0.6 when the references are read from the names of the columns).",
            needs: "Tables named with the prefixes of a Data Vault and their references.",
            fix: "Move the reference to a link between the two hubs.",
            ignore: "A reference to a table of reference data.",
            applies_to: AppliesTo::Both,
            run: hub_with_references,
        },
        FnRule {
            code: "DV006",
            title: "Reference to a satellite",
            summary: "A table of the vault refers to a satellite.",
            why: "A satellite is history, many rows per key: nothing should hang on one of its rows. What refers to it should refer to the hub or link it describes.",
            weight: "0.6 for each satellite referred to.",
            needs: "Tables named with the prefixes of a Data Vault and their references.",
            fix: "Refer to the parent of the satellite (its hub or link) instead.",
            ignore: "Point-in-time and bridge tables, which are built on satellites.",
            applies_to: AppliesTo::Both,
            run: reference_to_satellite,
        },
        FnRule {
            code: "DV007",
            title: "Satellite without history",
            summary: "A satellite has no load date, or its parent key is unique in it: one row per parent.",
            why: "A satellite keeps the history of the descriptions: each change is a new row, keyed by the parent key and the load date. Without them, a load overwrites the past.",
            weight: "No load date 0.5; parent key unique 0.5; both 0.75.",
            needs: "The columns of the satellites, with their keys.",
            fix: "Add a load date (load_dts) and key the satellite by the parent hash key and the load date.",
            ignore: "A satellite meant to hold only the latest state (then it is no satellite).",
            applies_to: AppliesTo::Nodes,
            run: without_history,
        },
        FnRule {
            code: "DV008",
            title: "Satellite with a key of its own",
            summary: "A satellite holds a hash key that leads to no parent.",
            why: "A hash key identifies something: a satellite with one of its own describes a thing of its own, a hub or a link in disguise.",
            weight: "0.5 for any number of such keys.",
            needs: "The columns of the satellites (a hash key ends with _hk, _hkey or _hash_key).",
            fix: "Make the thing it identifies a hub (or a link) and hang the satellite on it.",
            ignore: "A hash key of a parent not referred to yet (then the reference is what is missing).",
            applies_to: AppliesTo::Nodes,
            run: key_of_its_own,
        },
        FnRule {
            code: "DV009",
            title: "Hub or link without key",
            summary: "A hub or a link has no primary key nor unique column.",
            why: "The hash key of a hub or link is what the links and satellites hang on: unique, it keeps a business key from being loaded twice.",
            weight: "0.4 for each hub or link.",
            needs: "The columns of the hubs and links, with their keys.",
            fix: "Declare the hash key the primary key.",
            ignore: "A database whose keys were not read.",
            applies_to: AppliesTo::Nodes,
            run: without_key,
        },
        FnRule {
            code: "DV010",
            title: "Vault depending on what it feeds",
            summary: "A table of the vault refers to a table of the staging, landing or information mart layer, or the raw vault to the business vault.",
            why: "The data flows from landing and staging into the raw vault, then the business vault, then the marts: a table depending on a layer downstream (or on the transient staging) ties the layers in a loop.",
            weight: "0.6 for each table referred to.",
            needs: "The layers of the tables, told by the names of their schemas (staging, raw_vault, mart...) or the prefixes of their names.",
            fix: "Load what the table needs into the vault, and refer to that.",
            ignore: "Reference data kept in a schema named otherwise.",
            applies_to: AppliesTo::Both,
            run: against_the_flow,
        },
        FnRule {
            code: "DV011",
            title: "Hub described by nothing",
            summary: "No satellite and no link refers to a hub.",
            why: "A hub alone is a list of keys: without a satellite nor a link, it says nothing and joins nothing.",
            weight: "0.3 for each hub.",
            needs: "Tables named with the prefixes of a Data Vault and their references.",
            fix: "Declare the references of its satellites and links, or drop it.",
            ignore: "A hub just created, its satellites to come.",
            applies_to: AppliesTo::Nodes,
            run: hub_alone,
        },
    ];
    list.into_iter()
        .map(|rule| Box::new(rule) as Box<dyn Rule>)
        .collect()
}

/// What a table is in a Data Vault, by the prefix of its name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Hub,
    Link,
    Satellite,
    Other,
}

const PREFIXES: &[(Kind, &[&str])] = &[
    (Kind::Hub, &["hub_", "h_"]),
    (Kind::Link, &["link_", "lnk_", "l_"]),
    (
        Kind::Satellite,
        &["sat_", "s_", "lsat_", "msat_", "esat_", "ma_sat_"],
    ),
];

/// What a table is by the prefix of its name (the longest that matches wins), and its name without it.
pub(crate) fn kind_of(name: &str) -> (Kind, String) {
    let lower = name.to_lowercase();
    let mut best: Option<(Kind, &str)> = None;
    for (kind, prefixes) in PREFIXES {
        for prefix in *prefixes {
            if lower.starts_with(prefix)
                && lower.len() > prefix.len()
                && best.is_none_or(|(_, known)| prefix.len() > known.len())
            {
                best = Some((*kind, prefix));
            }
        }
    }
    match best {
        Some((kind, prefix)) => (kind, lower[prefix.len()..].to_owned()),
        None => (Kind::Other, lower),
    }
}

/// The layer of the architecture a table stands in, in the order the data flows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Layer {
    Landing,
    Staging,
    RawVault,
    BusinessVault,
    Mart,
    Reference,
    Other,
}

impl Layer {
    fn label(self) -> &'static str {
        match self {
            Self::Landing => "landing",
            Self::Staging => "staging",
            Self::RawVault => "raw vault",
            Self::BusinessVault => "business vault",
            Self::Mart => "information mart",
            Self::Reference => "reference",
            Self::Other => "other",
        }
    }
}

/// The words naming the schema of each layer, and the prefixes (ending with `_`) of the names of its tables: as the viewer
/// tells them (`vaultLayerOf`).
const LAYERS: &[(Layer, &[&str])] = &[
    (
        Layer::Landing,
        &[
            "landing",
            "land",
            "ldg",
            "lnd",
            "ingest",
            "ingestion",
            "ldg_",
            "lnd_",
        ],
    ),
    (
        Layer::Staging,
        &["staging", "stage", "stg", "psa", "stg_", "stage_"],
    ),
    (
        Layer::RawVault,
        &[
            "raw_vault",
            "rawvault",
            "rv",
            "rdv",
            "dv",
            "vault",
            "data_vault",
            "datavault",
            "rv_",
        ],
    ),
    (
        Layer::BusinessVault,
        &[
            "business_vault",
            "businessvault",
            "bv",
            "bdv",
            "bv_",
            "pit_",
            "brg_",
            "bridge_",
        ],
    ),
    (
        Layer::Mart,
        &[
            "information_mart",
            "infomart",
            "mart",
            "marts",
            "datamart",
            "data_mart",
            "im",
            "dm",
            "presentation",
            "mart_",
            "im_",
            "dim_",
            "fact_",
            "fct_",
        ],
    ),
    (
        Layer::Reference,
        &["reference", "ref", "reference_data", "ref_"],
    ),
];

/// How well `schema` is named by `word`: the length of the word when it is the name or one of its parts cut by `_`.
fn schema_match(schema: &str, word: &str) -> usize {
    let named = schema == word
        || schema.starts_with(&format!("{word}_"))
        || schema.ends_with(&format!("_{word}"))
        || schema.contains(&format!("_{word}_"));
    if named { word.len() } else { 0 }
}

/// The layer a table stands in: the one its schema is named after (the longest word wins), else the one the prefix of its
/// name tells, else the raw vault for a hub, a link or a satellite.
pub(crate) fn layer_of(schema: &str, name: &str, kind: Kind) -> Layer {
    let (schema, name) = (schema.to_lowercase(), name.to_lowercase());
    let mut by_schema: Option<(Layer, usize)> = None;
    let mut by_name: Option<(Layer, usize)> = None;
    for (layer, words) in LAYERS {
        for word in *words {
            if word.ends_with('_') {
                if name.starts_with(word)
                    && name.len() > word.len()
                    && by_name.is_none_or(|(_, length)| word.len() > length)
                {
                    by_name = Some((*layer, word.len()));
                }
            } else {
                let length = if schema.is_empty() {
                    0
                } else {
                    schema_match(&schema, word)
                };
                if length > 0 && by_schema.is_none_or(|(_, known)| length > known) {
                    by_schema = Some((*layer, length));
                }
            }
        }
    }
    by_schema
        .or(by_name)
        .map(|(layer, _)| layer)
        .unwrap_or(if kind == Kind::Other {
            Layer::Other
        } else {
            Layer::RawVault
        })
}

/// A reference of a table to another, by one of its columns.
#[derive(Debug, Clone)]
struct Reference {
    column: usize,
    target: usize,
    guessed: bool,
}

#[derive(Debug)]
struct Table {
    node: usize,
    kind: Kind,
    stem: String,
    layer: Layer,
    columns: Vec<usize>,
    references: Vec<Reference>,
}

/// The tables of the data model, what each is in the vault, and the references between them.
struct Vault<'c, 'g> {
    context: &'c Context<'g>,
    tables: Vec<Table>,
}

impl<'c, 'g> Vault<'c, 'g> {
    fn read(context: &'c Context<'g>) -> Self {
        let mut tables: Vec<Table> = Vec::new();
        let mut table_at: HashMap<usize, usize> = HashMap::new();
        for node in context.nodes() {
            if !matches!(context.kind(node), NodeKind::Table | NodeKind::View) {
                continue;
            }
            let data = context.node(node);
            let schema = data
                .parent
                .as_deref()
                .and_then(|parent| context.position(parent))
                .map_or_else(
                    || data.id.split("::").next().unwrap_or_default().to_owned(),
                    |parent| context.node(parent).name.clone(),
                );
            let (kind, stem) = kind_of(&data.name);
            let columns = context
                .members(node)
                .iter()
                .copied()
                .filter(|&member| context.kind(member) == NodeKind::Column)
                .collect();
            table_at.insert(node, tables.len());
            tables.push(Table {
                node,
                kind,
                stem,
                layer: layer_of(&schema, &data.name, kind),
                columns,
                references: Vec::new(),
            });
        }
        // the references guessed from the names count too: a data model often declares none
        let parent_of = |column: usize| {
            context
                .node(column)
                .parent
                .as_deref()
                .and_then(|parent| context.position(parent))
        };
        for edge in &context.graph.edges {
            if edge.kind != EdgeKind::References {
                continue;
            }
            let (Some(source), Some(target)) = (
                context.position(&edge.source),
                context.position(&edge.target),
            ) else {
                continue;
            };
            let (Some(holder), Some(referred)) = (
                parent_of(source).and_then(|table| table_at.get(&table).copied()),
                parent_of(target).and_then(|table| table_at.get(&table).copied()),
            ) else {
                continue;
            };
            if holder == referred {
                continue;
            }
            tables[holder].references.push(Reference {
                column: source,
                target: referred,
                guessed: edge.confidence == Confidence::Heuristic,
            });
        }
        Self { context, tables }
    }

    fn name(&self, table: usize) -> String {
        self.context.short(self.tables[table].node)
    }

    fn id(&self, table: usize) -> &str {
        &self.context.node(self.tables[table].node).id
    }

    fn of_kind(&self, kind: Kind) -> impl Iterator<Item = usize> + '_ {
        (0..self.tables.len()).filter(move |&table| self.tables[table].kind == kind)
    }

    /// The tables `table` refers to, each once, guessed only when every reference to it is.
    fn referred(&self, table: usize) -> BTreeMap<usize, bool> {
        let mut referred: BTreeMap<usize, bool> = BTreeMap::new();
        for reference in &self.tables[table].references {
            let guessed = referred.entry(reference.target).or_insert(true);
            *guessed &= reference.guessed;
        }
        referred
    }

    /// The tables referring to `table`.
    fn referring(&self, table: usize) -> BTreeSet<usize> {
        (0..self.tables.len())
            .filter(|&other| {
                self.tables[other]
                    .references
                    .iter()
                    .any(|reference| reference.target == table)
            })
            .collect()
    }

    fn column_name(&self, column: usize) -> String {
        self.context.node(column).name.to_lowercase()
    }

    fn flag(&self, column: usize, key: &str) -> bool {
        matches!(
            self.context.node(column).attrs.get(key),
            Some(AttrValue::Bool(true))
        )
    }

    /// A finding about a table, and the same weight on each reference named.
    fn report(
        &self,
        found: &mut Findings<'_>,
        table: usize,
        weight: f64,
        message: String,
        links: &[(usize, &str)],
    ) {
        found.node(
            self.context,
            self.tables[table].node,
            weight,
            message,
            links
                .iter()
                .map(|&(other, role)| involved(self.id(other), role))
                .collect(),
        );
        for &(other, _) in links {
            found.link(
                self.id(table),
                self.id(other),
                "references",
                weight,
                "against the Data Vault method",
            );
        }
    }
}

const fn guessed(weight: f64, guessed: bool) -> f64 {
    if guessed { weight * GUESSED } else { weight }
}

fn names(vault: &Vault<'_, '_>, tables: impl IntoIterator<Item = usize>) -> String {
    listed(
        &tables
            .into_iter()
            .map(|table| vault.name(table))
            .collect::<Vec<_>>(),
        NAMES,
    )
}

/// The hubs and links among the tables referred to.
fn parents(vault: &Vault<'_, '_>, table: usize) -> BTreeMap<usize, bool> {
    vault
        .referred(table)
        .into_iter()
        .filter(|(target, _)| matches!(vault.tables[*target].kind, Kind::Hub | Kind::Link))
        .collect()
}

fn several_parents(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for satellite in vault.of_kind(Kind::Satellite) {
        let parents = parents(&vault, satellite);
        if parents.len() < 2 {
            continue;
        }
        let all_guessed = parents.values().all(|&guess| guess);
        let links: Vec<(usize, &str)> = parents.keys().map(|&parent| (parent, "parent")).collect();
        vault.report(
            found,
            satellite,
            guessed(0.8, all_guessed),
            format!(
                "`{}` describes {} parents: {}. A satellite hangs on one hub or one link; the keys it holds together are a link not modelled.",
                vault.name(satellite),
                parents.len(),
                names(&vault, parents.keys().copied())
            ),
            &links,
        );
    }
}

fn without_parent(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for satellite in vault.of_kind(Kind::Satellite) {
        if !parents(&vault, satellite).is_empty() {
            continue;
        }
        let stem = &vault.tables[satellite].stem;
        let named = (0..vault.tables.len()).find(|&other| {
            matches!(vault.tables[other].kind, Kind::Hub | Kind::Link)
                && !vault.tables[other].stem.is_empty()
                && stem.starts_with(&vault.tables[other].stem)
        });
        let (weight, message) = match named {
            Some(parent) => (
                0.3,
                format!(
                    "`{}` refers to no hub nor link: only its name ties it to `{}`.",
                    vault.name(satellite),
                    vault.name(parent)
                ),
            ),
            None => (
                0.6,
                format!(
                    "`{}` refers to no hub nor link: nothing tells what it describes.",
                    vault.name(satellite)
                ),
            ),
        };
        vault.report(found, satellite, weight, message, &[]);
    }
}

fn too_few_hubs(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for link in vault.of_kind(Kind::Link) {
        // a link may join a hub to itself (from and to): its keys are counted, not its hubs
        let keys: BTreeSet<usize> = vault.tables[link]
            .references
            .iter()
            .filter(|reference| vault.tables[reference.target].kind == Kind::Hub)
            .map(|reference| reference.column)
            .collect();
        if keys.len() >= 2 {
            continue;
        }
        let hubs: Vec<usize> = vault
            .referred(link)
            .into_keys()
            .filter(|&target| vault.tables[target].kind == Kind::Hub)
            .collect();
        let message = if hubs.is_empty() {
            format!(
                "`{}` holds the key of no hub: it relates nothing.",
                vault.name(link)
            )
        } else {
            format!(
                "`{}` holds the key of a single hub, {}: a relationship needs two.",
                vault.name(link),
                names(&vault, hubs.iter().copied())
            )
        };
        vault.report(
            found,
            link,
            if hubs.is_empty() { 0.7 } else { 0.6 },
            message,
            &[],
        );
    }
}

fn link_on_link(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for link in vault.of_kind(Kind::Link) {
        for (target, guess) in vault.referred(link) {
            if vault.tables[target].kind != Kind::Link {
                continue;
            }
            vault.report(
                found,
                link,
                guessed(0.4, guess),
                format!(
                    "`{}` refers to the link `{}`: a link should join hubs.",
                    vault.name(link),
                    vault.name(target)
                ),
                &[(target, "link referred to")],
            );
        }
    }
}

fn hub_with_references(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for hub in vault.of_kind(Kind::Hub) {
        let referred: Vec<(usize, bool)> = vault
            .referred(hub)
            .into_iter()
            .filter(|(target, _)| vault.tables[*target].layer != Layer::Reference)
            .collect();
        if referred.is_empty() {
            continue;
        }
        let links: Vec<(usize, &str)> = referred
            .iter()
            .map(|&(target, _)| (target, "referred to"))
            .collect();
        vault.report(
            found,
            hub,
            guessed(0.7, referred.iter().all(|&(_, guess)| guess)),
            format!(
                "The hub `{}` refers to {}: a hub holds a business key only, a relationship belongs in a link.",
                vault.name(hub),
                names(&vault, referred.iter().map(|&(target, _)| target))
            ),
            &links,
        );
    }
}

fn reference_to_satellite(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for table in 0..vault.tables.len() {
        if vault.tables[table].kind == Kind::Other {
            continue;
        }
        for (target, guess) in vault.referred(table) {
            if vault.tables[target].kind != Kind::Satellite {
                continue;
            }
            vault.report(
                found,
                table,
                guessed(0.6, guess),
                format!(
                    "`{}` refers to the satellite `{}`: refer to the hub or link it describes.",
                    vault.name(table),
                    vault.name(target)
                ),
                &[(target, "satellite referred to")],
            );
        }
    }
}

/// The names a load date column goes by.
const LOAD_DATES: &[&str] = &[
    "load_dts",
    "load_date",
    "load_datetime",
    "load_ts",
    "load_timestamp",
    "ldts",
    "loaded_at",
    "load_time",
    "dv_load_dts",
    "dss_load_date",
];

fn without_history(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for satellite in vault.of_kind(Kind::Satellite) {
        let table = &vault.tables[satellite];
        if table.columns.is_empty() {
            continue;
        }
        let dated = table.columns.iter().any(|&column| {
            let name = vault.column_name(column);
            LOAD_DATES.contains(&name.as_str())
                || (name.contains("load") && (name.ends_with("_dts") || name.ends_with("_date")))
        });
        let parents = parents(&vault, satellite);
        // the parent key alone unique: one row per parent, no room for a second version
        let unique_key: Vec<String> = table
            .references
            .iter()
            .filter(|reference| parents.contains_key(&reference.target))
            .filter(|reference| vault.flag(reference.column, "unique"))
            .map(|reference| vault.context.node(reference.column).name.clone())
            .collect();
        let mut reasons = Vec::new();
        if !dated {
            reasons.push("it has no load date".to_owned());
        }
        if !unique_key.is_empty() {
            reasons.push(format!(
                "its parent key {} is unique: one row per parent",
                listed(&unique_key, NAMES)
            ));
        }
        if reasons.is_empty() {
            continue;
        }
        let weight = if reasons.len() == 2 { 0.75 } else { 0.5 };
        vault.report(
            found,
            satellite,
            weight,
            format!(
                "`{}` keeps no history: {}.",
                vault.name(satellite),
                reasons.join(", and ")
            ),
            &[],
        );
    }
}

/// Whether a column is named as a hash key.
fn is_hash_key(name: &str) -> bool {
    name.ends_with("_hk") || name.ends_with("_hkey") || name.ends_with("_hash_key") || name == "hk"
}

fn key_of_its_own(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for satellite in vault.of_kind(Kind::Satellite) {
        let table = &vault.tables[satellite];
        let referring: BTreeSet<usize> = table
            .references
            .iter()
            .map(|reference| reference.column)
            .collect();
        let own: Vec<String> = table
            .columns
            .iter()
            .copied()
            .filter(|column| !referring.contains(column) && !vault.flag(*column, "foreignKey"))
            .filter(|&column| is_hash_key(&vault.column_name(column)))
            .map(|column| vault.context.node(column).name.clone())
            .collect();
        if own.is_empty() {
            continue;
        }
        vault.report(
            found,
            satellite,
            0.5,
            format!(
                "`{}` holds the hash key {} that leads to no parent: it identifies a thing of its own, a hub or a link in disguise.",
                vault.name(satellite),
                listed(&own, NAMES)
            ),
            &[],
        );
    }
}

fn without_key(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for table in (0..vault.tables.len())
        .filter(|&table| matches!(vault.tables[table].kind, Kind::Hub | Kind::Link))
    {
        let columns = &vault.tables[table].columns;
        if columns.is_empty()
            || columns
                .iter()
                .any(|&column| vault.flag(column, "primaryKey") || vault.flag(column, "unique"))
        {
            continue;
        }
        let what = if vault.tables[table].kind == Kind::Hub {
            "hub"
        } else {
            "link"
        };
        vault.report(
            found,
            table,
            0.4,
            format!(
                "The {what} `{}` has no primary key nor unique column: nothing keeps a key from being loaded twice.",
                vault.name(table)
            ),
            &[],
        );
    }
}

fn against_the_flow(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for table in 0..vault.tables.len() {
        let layer = vault.tables[table].layer;
        if !matches!(layer, Layer::RawVault | Layer::BusinessVault) {
            continue;
        }
        for (target, guess) in vault.referred(table) {
            let upstream = vault.tables[target].layer;
            let wrong = matches!(upstream, Layer::Landing | Layer::Staging | Layer::Mart)
                || (layer == Layer::RawVault && upstream == Layer::BusinessVault);
            if !wrong {
                continue;
            }
            vault.report(
                found,
                table,
                guessed(0.6, guess),
                format!(
                    "`{}`, in the {}, refers to `{}`, in the {}: the vault depends on a layer it should feed or be fed by only.",
                    vault.name(table),
                    layer.label(),
                    vault.name(target),
                    upstream.label()
                ),
                &[(target, "referred to")],
            );
        }
    }
}

fn hub_alone(context: &Context<'_>, found: &mut Findings<'_>) {
    let vault = Vault::read(context);
    for hub in vault.of_kind(Kind::Hub) {
        let described = vault
            .referring(hub)
            .into_iter()
            .any(|other| matches!(vault.tables[other].kind, Kind::Satellite | Kind::Link));
        if described {
            continue;
        }
        vault.report(
            found,
            hub,
            0.3,
            format!(
                "No satellite nor link refers to the hub `{}`: it says nothing and joins nothing.",
                vault.name(hub)
            ),
            &[],
        );
    }
}
