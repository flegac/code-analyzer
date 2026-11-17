//! The `problem-report/1` document (see `docs/problem-report-format.md`): what an audit found, in a form any viewer can
//! read. Findings carry a code that is specific to a lens (`DOP001`, `ARC002`...), the catalogue of the
//! rules that ran says what each code means, and the measures give every node and link a weight from 0.0 (correct) to
//! 1.0 (a problem).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub const REPORT_SCHEMA: &str = "problem-report/1";

/// A reading of the code, with the rules that tell what is wrong in it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Lens {
    DataOriented,
    Structure,
    DeadCode,
    DataVault,
}

impl Lens {
    pub const ALL: [Lens; 4] = [
        Lens::DataOriented,
        Lens::Structure,
        Lens::DeadCode,
        Lens::DataVault,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::DataOriented => "data-oriented",
            Self::Structure => "structure",
            Self::DeadCode => "dead-code",
            Self::DataVault => "data-vault",
        }
    }

    /// The prefix of the codes of its rules.
    pub fn prefix(self) -> &'static str {
        match self {
            Self::DataOriented => "DOP",
            Self::Structure => "ARC",
            Self::DeadCode => "DEAD",
            Self::DataVault => "DV",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::DataOriented => "Data oriented",
            Self::Structure => "Structure",
            Self::DeadCode => "Dead code",
            Self::DataVault => "Data Vault",
        }
    }

    pub fn summary(self) -> &'static str {
        match self {
            Self::DataOriented => {
                "Data belongs to the type that holds it. A problem is data written by operations of other types and files."
            }
            Self::Structure => {
                "The architecture: files should not import one another in circles, nor hold or import too much, and types should not inherit through long chains."
            }
            Self::DeadCode => {
                "Code that nothing reaches: functions, methods, data and types that no other code of the project uses, or that only unused code uses."
            }
            Self::DataVault => {
                "The design of a Data Vault: a satellite describes one hub or one link and keeps history, a link joins hubs, a hub holds a business key only, and the vault depends on nothing downstream."
            }
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|lens| lens.id() == text)
    }
}

/// What a rule looks at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AppliesTo {
    Nodes,
    Links,
    Both,
}

/// How serious a finding is, from its weight.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Level {
    Low,
    Medium,
    High,
    Critical,
}

impl Level {
    pub fn of(weight: f64) -> Self {
        match weight {
            w if w >= 0.75 => Self::Critical,
            w if w >= 0.5 => Self::High,
            w if w >= 0.25 => Self::Medium,
            _ => Self::Low,
        }
    }
}

/// A rule of the catalogue: its code, and what it means written for the person reading the report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleInfo {
    pub code: String,
    pub title: String,
    /// What it detects.
    pub summary: String,
    /// Why it is a problem.
    pub why: String,
    /// How the weight grows, in words and numbers.
    pub weight: String,
    /// What the graph must hold for the rule to see anything.
    pub needs: String,
    /// How to correct what it finds.
    #[serde(default)]
    pub fix: String,
    /// When what it finds is fine and can be left alone.
    #[serde(default)]
    pub ignore: String,
    pub applies_to: AppliesTo,
}

/// What a finding is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Subject {
    Node {
        id: String,
    },
    Link {
        source: String,
        target: String,
        edge: String,
    },
}

/// A node a finding is about besides its subject, and the part it plays in the problem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Involved {
    pub id: String,
    pub role: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Finding {
    /// A code of the catalogue.
    pub code: String,
    /// 0.0 (correct) to 1.0 (a problem).
    pub weight: f64,
    pub level: Level,
    pub subject: Subject,
    /// What to read to understand and correct it.
    pub message: String,
    /// The other nodes of the problem: the members of a cycle, the operations that write the data...
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub involves: Vec<Involved>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkMeasure {
    pub source: String,
    pub target: String,
    pub weight: f64,
}

/// The weight of every node and link that has one (what is not listed is correct).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Measures {
    pub nodes: BTreeMap<String, f64>,
    pub links: Vec<LinkMeasure>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub nodes: usize,
    pub links: usize,
    pub findings: usize,
    pub by_level: BTreeMap<Level, usize>,
    pub by_code: BTreeMap<String, usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphRef {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    pub generated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Report {
    pub schema: String,
    pub lens: Lens,
    pub graph: GraphRef,
    pub generator: crate::graph::Generator,
    /// The rules that ran.
    pub rules: Vec<RuleInfo>,
    /// Heaviest first.
    pub findings: Vec<Finding>,
    pub measures: Measures,
    pub summary: Summary,
}
