//! The kinds of nodes and edges, and what is known about them.

use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    /// A folder of the source tree.
    Package,
    /// A source file.
    Module,
    Class,
    Interface,
    Enum,
    Field,
    Variable,
    Constant,
    Function,
    Method,
    Symbol,
    /// A schema of a database (a data model, not code).
    Schema,
    Table,
    View,
    Column,
}

impl NodeKind {
    /// Data nodes are what transformations read and write.
    pub fn is_data(self) -> bool {
        matches!(self, Self::Field | Self::Variable | Self::Constant)
    }

    /// Classes, interfaces and enums: what fields are typed with and what is inherited.
    pub fn is_type(self) -> bool {
        matches!(self, Self::Class | Self::Interface | Self::Enum)
    }

    /// What a data model is made of: none of it is code.
    pub fn is_data_model(self) -> bool {
        matches!(self, Self::Schema | Self::Table | Self::View | Self::Column)
    }

    pub fn is_transformation(self) -> bool {
        matches!(self, Self::Function | Self::Method)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EdgeKind {
    Contains,
    Imports,
    Calls,
    Reads,
    Writes,
    Extends,
    Implements,
    TypeOf,
    /// A column of a foreign key to the column it refers to.
    References,
}

impl EdgeKind {
    /// The name the document uses.
    pub fn name(self) -> &'static str {
        match self {
            Self::Contains => "contains",
            Self::Imports => "imports",
            Self::Calls => "calls",
            Self::Reads => "reads",
            Self::Writes => "writes",
            Self::Extends => "extends",
            Self::Implements => "implements",
            Self::TypeOf => "type_of",
            Self::References => "references",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Confidence {
    Exact,
    Heuristic,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Origin {
    #[default]
    Internal,
    External,
}

/// Attribute of the nodes that are tests, set by the rules of the language plugins.
pub const TEST_ATTR: &str = "test";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AttrValue {
    Bool(bool),
    Number(u32),
    Text(String),
}
