//! What a table is in a Data Vault, and the layer it stands in. The parser writes it on the tables of a data model;
//! the audit reads it back; the viewer uses the same words (see `core/graph/vault.ts`). This is the one place where
//! the prefixes and the names of the layers are written down.

use std::collections::BTreeMap;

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

/// What a table is by the prefix of its name (the longest that matches wins), and its name without it.
pub fn kind_of(name: &str) -> (Kind, String) {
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
        &["landing", "land", "ldg", "lnd", "ingest", "ingestion", "ldg_", "lnd_"],
    ),
    (Layer::Staging, &["staging", "stage", "stg", "psa", "stg_", "stage_"]),
    (
        Layer::RawVault,
        &[
            "raw_vault", "rawvault", "rv", "rdv", "dv", "vault", "data_vault", "datavault", "rv_",
        ],
    ),
    (
        Layer::BusinessVault,
        &["business_vault", "businessvault", "bv", "bdv", "bv_", "pit_", "brg_", "bridge_"],
    ),
    (
        Layer::Mart,
        &[
            "information_mart", "infomart", "mart", "marts", "datamart", "data_mart", "im", "dm", "presentation",
            "mart_", "im_", "dim_", "fact_", "fct_",
        ],
    ),
    (Layer::Reference, &["reference", "ref", "reference_data", "ref_"]),
];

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

/// What a table is, what layer it stands in, and where the layer came from. The schema wins over the name, and a vault
/// table with neither is raw (or business when it is a point-in-time or a bridge, which belong to the business vault).
pub fn classify(schema: &str, name: &str) -> (Kind, String, Layer, Confidence) {
    let (kind, stem) = kind_of(name);
    let (layer, confidence) = layer_for(schema, name, kind);
    (kind, stem, layer, confidence)
}

/// The layer of a table whose kind is already known.
fn layer_for(schema: &str, name: &str, kind: Kind) -> (Layer, Confidence) {
    let (schema, lower) = (schema.to_lowercase(), name.to_lowercase());
    let mut by_schema: Option<(Layer, usize)> = None;
    let mut by_name: Option<(Layer, usize)> = None;
    for (layer, words) in LAYERS {
        for word in *words {
            if word.ends_with('_') {
                if lower.starts_with(word)
                    && lower.len() > word.len()
                    && by_name.is_none_or(|(_, length)| word.len() > length)
                {
                    by_name = Some((*layer, word.len()));
                }
            } else {
                let length = if schema.is_empty() { 0 } else { schema_match(&schema, word) };
                if length > 0 && by_schema.is_none_or(|(_, known)| length > known) {
                    by_schema = Some((*layer, length));
                }
            }
        }
    }
    if let Some((layer, _)) = by_schema {
        (layer, Confidence::Schema)
    } else if let Some((layer, _)) = by_name {
        (layer, Confidence::Name)
    } else {
        (
            match kind {
                Kind::Pit | Kind::Bridge => Layer::BusinessVault,
                Kind::Hub | Kind::Link | Kind::Satellite => Layer::RawVault,
                Kind::Other => Layer::Other,
            },
            Confidence::Default,
        )
    }
}

/// The layer by name only, for graphs that do not carry the parser's attributes.
pub fn layer_of(schema: &str, name: &str, kind: Kind) -> Layer {
    layer_for(schema, name, kind).0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_a_pit_as_a_business_structure_even_without_a_schema() {
        let (kind, stem, layer, confidence) = classify("public", "pit_customer");
        assert_eq!(kind, Kind::Pit);
        assert_eq!(stem, "customer");
        assert_eq!(layer, Layer::BusinessVault);
        assert_eq!(confidence, Confidence::Name);
    }

    #[test]
    fn a_schema_names_the_layer_before_the_name_of_the_table() {
        let (kind, _, layer, confidence) = classify("raw_vault", "pit_customer");
        assert_eq!(kind, Kind::Pit);
        assert_eq!(layer, Layer::RawVault);
        assert_eq!(confidence, Confidence::Schema);
    }

    #[test]
    fn reads_kind_and_layer_back_from_the_attributes() {
        let mut attrs = BTreeMap::new();
        attrs.insert("vault".to_owned(), AttrValue::Text("bridge".into()));
        attrs.insert("vaultLayer".to_owned(), AttrValue::Text("Business Vault".into()));
        assert_eq!(Kind::from_attr(&attrs), Some(Kind::Bridge));
        assert_eq!(Layer::from_attr(&attrs), Some(Layer::BusinessVault));
    }
}
