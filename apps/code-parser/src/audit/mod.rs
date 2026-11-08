//! The audit of a graph: rules that tell where a design goes wrong, and the report they produce. It reads a
//! `code-graph/3` and knows nothing of how the graph was parsed nor of how it will be shown: the report is the only thing
//! that leaves (`docs/problem-report-format.md`).

mod context;
mod digest;
mod engine;
pub mod louvain;
mod report;
mod rules;
pub mod scc;

pub use context::AuditOptions;
pub use digest::{DIGEST_SCHEMA, Digest, DigestOptions, digest};
pub use engine::{Findings, FnRule, Rule, audit, catalogue, combined};
pub use report::{
    AppliesTo, Finding, GraphRef, Involved, Level, LinkMeasure, Measures, Notion, REPORT_SCHEMA,
    Report, RuleInfo, Subject, Summary,
};

#[cfg(test)]
mod dead_tests;
#[cfg(test)]
mod tests;
