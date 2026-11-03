//! `code-transform`: proposes a data-oriented regrouping of a `code-graph/3`.
//!
//! Data used by the same transformations is gathered into new types ([`propose`]); [`usage`]
//! extracts who uses what, [`louvain`] finds the groups, [`metrics`] compares the result with
//! the current structure.

/// The community detection lives with the audit, which needs it too.
pub use code_parser::audit::louvain;
pub mod metrics;
pub mod propose;
pub mod usage;
