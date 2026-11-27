//! What a table is in a Data Vault, and the layer it stands in. The parser writes it on the tables of a data model;
//! the audit reads it back; the viewer uses the same words (see `core/graph/vault.ts`). This is the one place where
//! the prefixes and the names of the layers are written down.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::AttrValue;

/// What a table is in a Data Vault. A point-in-time or a bridge table is a structure of the business vault built on
/// satellites, not an ordinary table: it has its own part to play in the drawing and in the rules.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Hub,
    Link,
    Pit,
    Bridge,
    Satellite,
    Other,
}

impl Kind {
    /// The word the viewer writes on a card and in the legend.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Hub => "hub",
            Self::Link => "link",
            Self::Pit => "pit",
            Self::Bridge => "bridge",
            Self::Satellite => "satellite",
            Self::Other => "other",
        }
    }

    /// The kind a parser attribute says, when it says one the viewer knows.
    pub fn from_attr(attrs: &BTreeMap<String, AttrValue>) -> Option<Self> {
        let Some(AttrValue::Text(value)) = attrs.get("vault") else {
            return None;
        };
        Some(match value.as_str() {
            "hub" => Self::Hub,
            "link" => Self::Link,
            "pit" => Self::Pit,
            "bridge" => Self::Bridge,
            "satellite" => Self::Satellite,
            "other" => Self::Other,
            _ => return None,
        })
    }
}

/// The prefixes of the names of each kind of table, lower case.
pub const PREFIXES: &[(Kind, &[&str])] = &[
    (Kind::Hub, &["hub_", "h_"]),
    (Kind::Link, &["link_", "lnk_", "l_"]),
    (Kind::Pit, &["pit_"]),
    (Kind::Bridge, &["brg_", "bridge_"]),
    (
        Kind::Satellite,
        &["sat_", "s_", "lsat_", "msat_", "esat_", "ma_sat_"],
    ),
];

/// The kinds in the order their prefixes are tried, `Other` never having one.
pub const KINDS: &[Kind] = &[
    Kind::Hub,
    Kind::Link,
    Kind::Pit,
    Kind::Bridge,
    Kind::Satellite,
];

/// The layers in the order the data flows through them; `Other` is never named by a pattern.
pub const LAYER_ORDER: &[Layer] = &[
    Layer::Landing,
    Layer::Staging,
    Layer::RawVault,
    Layer::BusinessVault,
    Layer::Mart,
    Layer::Reference,
];

/// The patterns a server uses to tell the parts and the layers of a Data Vault apart. The viewer keeps what the parser
/// writes, so this is the one place to change how a data model is read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub prefixes: Prefixes,
    pub layers: Layers,
}

/// The prefixes of the names of each kind of table, lower case.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Prefixes {
    pub hub: Vec<String>,
    pub link: Vec<String>,
    pub pit: Vec<String>,
    pub bridge: Vec<String>,
    pub satellite: Vec<String>,
}

impl Prefixes {
    pub fn of(&self, kind: Kind) -> &[String] {
        match kind {
            Kind::Hub => &self.hub,
            Kind::Link => &self.link,
            Kind::Pit => &self.pit,
            Kind::Bridge => &self.bridge,
            Kind::Satellite => &self.satellite,
            Kind::Other => &[],
        }
    }
}

/// The words naming the schema or the prefix of the table of each layer, lower case.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Layers {
    pub landing: Vec<String>,
    pub staging: Vec<String>,
    pub raw_vault: Vec<String>,
    pub business_vault: Vec<String>,
    pub mart: Vec<String>,
    pub reference: Vec<String>,
}

impl Layers {
    pub fn of(&self, layer: Layer) -> &[String] {
        match layer {
            Layer::Landing => &self.landing,
            Layer::Staging => &self.staging,
            Layer::RawVault => &self.raw_vault,
            Layer::BusinessVault => &self.business_vault,
            Layer::Mart => &self.mart,
            Layer::Reference => &self.reference,
            Layer::Other => &[],
        }
    }
}

fn words(pairs: &[(Layer, &[&str])], layer: Layer) -> Vec<String> {
    pairs
        .iter()
        .find(|(candidate, _)| *candidate == layer)
        .map(|(_, words)| words.iter().map(|word| (*word).to_owned()).collect())
        .unwrap_or_default()
}

fn prefixes_of(kind: Kind) -> Vec<String> {
    PREFIXES
        .iter()
        .find(|(candidate, _)| *candidate == kind)
        .map(|(_, words)| words.iter().map(|word| (*word).to_owned()).collect())
        .unwrap_or_default()
}

impl Default for Prefixes {
    fn default() -> Self {
        Self {
            hub: prefixes_of(Kind::Hub),
            link: prefixes_of(Kind::Link),
            pit: prefixes_of(Kind::Pit),
            bridge: prefixes_of(Kind::Bridge),
            satellite: prefixes_of(Kind::Satellite),
        }
    }
}

impl Default for Layers {
    fn default() -> Self {
        Self {
            landing: words(LAYERS, Layer::Landing),
            staging: words(LAYERS, Layer::Staging),
            raw_vault: words(LAYERS, Layer::RawVault),
            business_vault: words(LAYERS, Layer::BusinessVault),
            mart: words(LAYERS, Layer::Mart),
            reference: words(LAYERS, Layer::Reference),
        }
    }
}

impl Default for Config {
    fn default() -> Self {
        Self {
            prefixes: Prefixes::default(),
            layers: Layers::default(),
        }
    }
}

/// Reads the patterns from `path`, writing the shipped defaults there when the file does not exist yet.
#[cfg(feature = "server")]
pub fn load(path: &std::path::Path) -> anyhow::Result<Config> {
    if !path.exists() {
        let config = Config::default();
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        std::fs::write(path, serde_yaml_ng::to_string(&config)?)?;
        return Ok(config);
    }
    Ok(serde_yaml_ng::from_str(&std::fs::read_to_string(path)?)?)
}

/// What a table is by the prefix of its name (the longest that matches wins), and its name without it.
pub fn kind_of(name: &str) -> (Kind, String) {
    kind_in(
        PREFIXES
            .iter()
            .flat_map(|(kind, words)| words.iter().map(move |word| (*kind, *word))),
        name,
    )
}

/// The same with the prefixes chosen by the server.
pub fn kind_of_with(config: &Config, name: &str) -> (Kind, String) {
    kind_in(
        KINDS.iter().flat_map(|kind| {
            config
                .prefixes
                .of(*kind)
                .iter()
                .map(|word| (*kind, word.as_str()))
        }),
        name,
    )
}

fn kind_in<'a>(entries: impl Iterator<Item = (Kind, &'a str)>, name: &str) -> (Kind, String) {
    let lower = name.to_lowercase();
    let mut best: Option<(Kind, &'a str)> = None;
    for (kind, prefix) in entries {
        if lower.starts_with(prefix)
            && lower.len() > prefix.len()
            && best.is_none_or(|(_, known)| prefix.len() > known.len())
        {
            best = Some((kind, prefix));
        }
    }
    match best {
        Some((kind, prefix)) => (kind, lower[prefix.len()..].to_owned()),
        None => (Kind::Other, lower),
    }
}

/// The layer of the architecture a table stands in, in the order the data flows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Layer {
    Landing,
    Staging,
    RawVault,
    BusinessVault,
    Mart,
    Reference,
    Other,
}

impl Layer {
    /// The word used in the findings of the audit.
    pub fn label(self) -> &'static str {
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

    /// The value the viewer writes on a node, and the spelling it expects back.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Landing => "Landing",
            Self::Staging => "Staging",
            Self::RawVault => "Raw Vault",
            Self::BusinessVault => "Business Vault",
            Self::Mart => "Information Mart",
            Self::Reference => "Reference",
            Self::Other => "Other",
        }
    }

    /// The layer a parser attribute says, when it says one the viewer knows.
    pub fn from_attr(attrs: &BTreeMap<String, AttrValue>) -> Option<Self> {
        let Some(AttrValue::Text(value)) = attrs.get("vaultLayer") else {
            return None;
        };
        Some(match value.as_str() {
            "Landing" => Self::Landing,
            "Staging" => Self::Staging,
            "Raw Vault" => Self::RawVault,
            "Business Vault" => Self::BusinessVault,
            "Information Mart" => Self::Mart,
            "Reference" => Self::Reference,
            "Other" => Self::Other,
            _ => return None,
        })
    }
}

/// The words naming the schema of each layer, and the prefixes (ending with `_`) of the names of its tables.
pub const LAYERS: &[(Layer, &[&str])] = &[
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
        &["business_vault", "businessvault", "bv", "bdv", "bv_"],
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

/// The word a project puts in a table name to declare it belongs to the business vault: `hub_biz_order`, `hub_order_biz`.
pub const BUSINESS_MARK: &str = "biz";

/// Whether the name carries that mark as a word between underscores or at one of its ends.
pub fn has_business_mark(name: &str) -> bool {
    name.to_lowercase()
        .split('_')
        .any(|part| part == BUSINESS_MARK)
}

/// How well `schema` is named by `word`: the length of the word when it is the name or one of its parts cut by `_`.
fn schema_match(schema: &str, word: &str) -> usize {
    let named = schema == word
        || schema.starts_with(&format!("{word}_"))
        || schema.ends_with(&format!("_{word}"))
        || schema.contains(&format!("_{word}_"));
    if named { word.len() } else { 0 }
}

/// Where a layer was read from, so a viewer can tell a declared architecture from a guess.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Confidence {
    Schema,
    Name,
    Default,
}

impl Confidence {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Schema => "schema",
            Self::Name => "name",
            Self::Default => "default",
        }
    }
}

/// What a table is, what layer it stands in, and where the layer came from. An explicit mark in the table name wins,
/// then the schema, then the name; without any of them a vault table is raw, whatever its kind.
pub fn classify(schema: &str, name: &str) -> (Kind, String, Layer, Confidence) {
    classify_with(&Config::default(), schema, name)
}

/// The same with the kind prefixes and the layer words chosen by the server.
pub fn classify_with(
    config: &Config,
    schema: &str,
    name: &str,
) -> (Kind, String, Layer, Confidence) {
    let (kind, stem) = kind_of_with(config, name);
    let (layer, confidence) = layer_in(
        LAYER_ORDER.iter().flat_map(|layer| {
            config
                .layers
                .of(*layer)
                .iter()
                .map(|word| (*layer, word.as_str()))
        }),
        schema,
        name,
        kind,
    );
    (kind, stem, layer, confidence)
}

/// The layer by name only, for graphs that do not carry the parser's attributes.
pub fn layer_of(schema: &str, name: &str, kind: Kind) -> Layer {
    layer_in(
        LAYERS
            .iter()
            .flat_map(|(layer, words)| words.iter().map(move |word| (*layer, *word))),
        schema,
        name,
        kind,
    )
    .0
}

/// The layer of a table whose kind is already known, read from the given words.
fn layer_in<'a>(
    entries: impl Iterator<Item = (Layer, &'a str)>,
    schema: &str,
    name: &str,
    kind: Kind,
) -> (Layer, Confidence) {
    let (schema, lower) = (schema.to_lowercase(), name.to_lowercase());
    let mut by_schema: Option<(Layer, usize)> = None;
    let mut by_name: Option<(Layer, usize)> = None;
    for (layer, word) in entries {
        if word.ends_with('_') {
            if lower.starts_with(word)
                && lower.len() > word.len()
                && by_name.is_none_or(|(_, length)| word.len() > length)
            {
                by_name = Some((layer, word.len()));
            }
        } else {
            let length = if schema.is_empty() {
                0
            } else {
                schema_match(&schema, word)
            };
            if length > 0 && by_schema.is_none_or(|(_, known)| length > known) {
                by_schema = Some((layer, length));
            }
        }
    }
    if has_business_mark(name) {
        (Layer::BusinessVault, Confidence::Name)
    } else if let Some((layer, _)) = by_schema {
        (layer, Confidence::Schema)
    } else if let Some((layer, _)) = by_name {
        (layer, Confidence::Name)
    } else {
        (
            match kind {
                Kind::Other => Layer::Other,
                Kind::Hub | Kind::Link | Kind::Satellite | Kind::Pit | Kind::Bridge => {
                    Layer::RawVault
                }
            },
            Confidence::Default,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pit_is_raw_without_an_explicit_business_mark() {
        let (kind, stem, layer, confidence) = classify("public", "pit_customer");
        assert_eq!(kind, Kind::Pit);
        assert_eq!(stem, "customer");
        assert_eq!(layer, Layer::RawVault);
        assert_eq!(confidence, Confidence::Default);
    }

    #[test]
    fn a_business_mark_in_the_name_declares_the_layer() {
        let (_, _, layer, confidence) = classify("raw_vault", "hub_biz_customer");
        assert_eq!(layer, Layer::BusinessVault);
        assert_eq!(confidence, Confidence::Name);
        let (_, _, layer, confidence) = classify("public", "sat_customer_biz");
        assert_eq!(layer, Layer::BusinessVault);
        assert_eq!(confidence, Confidence::Name);
        let (_, _, layer, _) = classify("public", "link_customer_order");
        assert_eq!(layer, Layer::RawVault);
    }

    #[test]
    fn a_schema_names_the_layer_before_the_name_of_the_table() {
        let (kind, _, layer, confidence) = classify("raw_vault", "pit_customer");
        assert_eq!(kind, Kind::Pit);
        assert_eq!(layer, Layer::RawVault);
        assert_eq!(confidence, Confidence::Schema);
    }

    #[test]
    fn reads_prefixes_and_layers_from_a_configuration() {
        let mut config = Config::default();
        config.prefixes.link = vec!["rel_".into()];
        config.layers.business_vault = vec!["gold".into(), "rel_".into()];

        let (kind, stem, layer, confidence) =
            classify_with(&config, "public", "rel_customer_order");
        assert_eq!(kind, Kind::Link);
        assert_eq!(stem, "customer_order");
        assert_eq!(layer, Layer::BusinessVault);
        assert_eq!(confidence, Confidence::Name);
        // the shipped prefixes are no longer used once the configuration replaces them
        assert_eq!(kind_of_with(&config, "link_order").0, Kind::Other);
    }

    #[cfg(feature = "server")]
    #[test]
    fn the_shipped_example_is_the_default_configuration() {
        let example = include_str!("../../vault.example.yaml");
        assert_eq!(
            serde_yaml_ng::from_str::<Config>(example).unwrap(),
            Config::default()
        );
    }

    #[cfg(feature = "server")]
    #[test]
    fn the_default_configuration_round_trips_through_yaml() {
        let yaml = serde_yaml_ng::to_string(&Config::default()).unwrap();
        assert!(yaml.contains("businessVault:"), "{yaml}");
        assert_eq!(
            serde_yaml_ng::from_str::<Config>(&yaml).unwrap(),
            Config::default()
        );
    }

    #[test]
    fn reads_kind_and_layer_back_from_the_attributes() {
        let mut attrs = BTreeMap::new();
        attrs.insert("vault".to_owned(), AttrValue::Text("bridge".into()));
        attrs.insert(
            "vaultLayer".to_owned(),
            AttrValue::Text("Business Vault".into()),
        );
        assert_eq!(Kind::from_attr(&attrs), Some(Kind::Bridge));
        assert_eq!(Layer::from_attr(&attrs), Some(Layer::BusinessVault));
    }
}
