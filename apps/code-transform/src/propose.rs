//! Builds the proposed regrouping: new types made of the data used together, each owning the
//! transformations that use it most.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use code_parser::graph::{
    AttrValue, CodeGraph, Confidence, EdgeKind, Generator, GraphBuilder, Meta, Node, NodeKind,
    Origin,
};
use serde::Serialize;

use crate::metrics::{Metrics, evaluate, group_cohesion};
use crate::usage::{Usage, UsageOptions};

mod naming;
mod partition;
mod rebuild;

use self::naming::*;
use self::partition::*;
use self::rebuild::*;

/// Id of the synthetic module holding the proposed types.
pub const MODULE: &str = "proposed";

#[derive(Debug, Clone)]
pub struct Options {
    pub usage: UsageOptions,
    /// Louvain resolution: above 1 gives more, smaller groups.
    pub resolution: f64,
    /// Data pairs whose usage similarity is lower are considered unrelated.
    pub min_similarity: f64,
    pub generated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GroupReport {
    pub name: String,
    pub cohesion: f64,
    /// Original ids of the data in the group.
    pub fields: Vec<String>,
    /// Original ids of the transformations that became its methods.
    pub methods: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Move {
    pub data: String,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Report {
    pub source: String,
    pub before: Metrics,
    pub after: Metrics,
    pub groups: Vec<GroupReport>,
    /// Data that ends up outside the type it is declared in.
    pub moved: Vec<Move>,
    /// Data nothing reads or writes.
    pub unused: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct Proposal {
    pub graph: CodeGraph,
    pub report: Report,
}

pub fn propose(graph: &CodeGraph, options: &Options) -> Proposal {
    let usage = Usage::from_graph(graph, options.usage);
    let similarity = usage.similarity_graph(options.min_similarity);

    let before = current_partition(&usage);
    let after = proposed_partition(&usage, &similarity.communities(options.resolution));
    let names = group_names(&usage, &before, &after);

    let report_metrics = (
        evaluate(&usage, &similarity, &before, options.resolution),
        evaluate(&usage, &similarity, &after, options.resolution),
    );

    let homes: Vec<Option<usize>> = (0..usage.transformations.len())
        .map(|t| home_of(&usage, &after, t))
        .collect();
    let output = build_graph(graph, &usage, &after, &names, &homes, options);

    let mut members: BTreeMap<usize, (Vec<String>, Vec<String>)> = BTreeMap::new();
    for (data, &group) in after.iter().enumerate() {
        members
            .entry(group)
            .or_default()
            .0
            .push(usage.data[data].clone());
    }
    for (transformation, home) in homes.iter().enumerate() {
        if let Some(group) = home {
            members
                .entry(*group)
                .or_default()
                .1
                .push(usage.transformations[transformation].clone());
        }
    }
    let group_reports = members
        .into_iter()
        .map(|(group, (fields, methods))| GroupReport {
            name: names[&group].clone(),
            cohesion: group_cohesion(&usage, &after, group),
            fields,
            methods,
        })
        .collect();

    let moved = (0..usage.data.len())
        .filter_map(|data| {
            let from = simple_name(&usage.current_group[data]).to_owned();
            let to = names[&after[data]].clone();
            (from != to).then(|| Move {
                data: usage.data[data].clone(),
                from,
                to,
            })
        })
        .collect();

    Proposal {
        graph: output,
        report: Report {
            source: graph.meta.name.clone(),
            before: report_metrics.0,
            after: report_metrics.1,
            groups: group_reports,
            moved,
            unused: usage
                .unused()
                .into_iter()
                .map(|data| usage.data[data].clone())
                .collect(),
        },
    }
}

pub(crate) fn simple_name(id: &str) -> &str {
    id.rsplit(['/', ':', '.']).next().unwrap_or(id)
}

/// Words of an identifier: `snake_case`, `camelCase` and `PascalCase` alike, lowercased.
pub(crate) fn tokens(name: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    let mut previous_lower = false;
    for character in name.chars() {
        if !character.is_alphanumeric() {
            if !current.is_empty() {
                words.push(std::mem::take(&mut current));
            }
            previous_lower = false;
            continue;
        }
        if character.is_uppercase() && previous_lower && !current.is_empty() {
            words.push(std::mem::take(&mut current));
        }
        previous_lower = character.is_lowercase() || character.is_numeric();
        current.extend(character.to_lowercase());
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

#[cfg(test)]
mod tests;
