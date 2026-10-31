//! `code-transform`: proposes a data-oriented regrouping of a `code-graph/3`.
//!
//! Data used by the same transformations is gathered into new types ([`propose`]); [`usage`]
//! extracts who uses what, [`louvain`] finds the groups, [`metrics`] compares the result with
//! the current structure.

pub mod louvain;
pub mod metrics;
pub mod propose;
pub mod usage;
