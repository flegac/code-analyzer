//! Quality of a grouping of data: how well it follows the usage (modularity, cohesion) and how
//! much transformations have to reach across groups (coupling).

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;

use crate::louvain::WeightedGraph;
use crate::usage::Usage;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Metrics {
    pub groups: usize,
    /// Newman modularity of the grouping on the data co-usage graph; higher is better.
    pub modularity: f64,
    /// Average share of a group's data touched by each transformation using the group; 1 is ideal.
    pub cohesion: f64,
    /// Number of times a transformation must reach into one more group than its own; lower is better.
    pub coupling: usize,
}

/// `partition[d]` is the group of data node `d`.
pub fn evaluate(
    usage: &Usage,
    similarity: &WeightedGraph,
    partition: &[usize],
    resolution: f64,
) -> Metrics {
    let groups: BTreeSet<usize> = partition.iter().copied().collect();
    let (touched, possible) = groups
        .iter()
        .fold((0.0, 0.0), |(touched, possible), &group| {
            let (group_touched, group_possible) = cohesion_terms(usage, partition, group);
            (touched + group_touched, possible + group_possible)
        });

    let coupling = usage
        .uses
        .iter()
        .map(|row| {
            row.iter()
                .map(|&(data, _)| partition[data])
                .collect::<BTreeSet<_>>()
                .len()
                .saturating_sub(1)
        })
        .sum();

    Metrics {
        groups: groups.len(),
        modularity: similarity.modularity(partition, resolution),
        cohesion: if possible > 0.0 {
            touched / possible
        } else {
            0.0
        },
        coupling,
    }
}

/// Cohesion of one group alone.
pub fn group_cohesion(usage: &Usage, partition: &[usize], group: usize) -> f64 {
    let (touched, possible) = cohesion_terms(usage, partition, group);
    if possible > 0.0 {
        touched / possible
    } else {
        0.0
    }
}

/// `(sum over transformations of the group data they touch, group size * number of transformations)`.
fn cohesion_terms(usage: &Usage, partition: &[usize], group: usize) -> (f64, f64) {
    let size = partition.iter().filter(|&&g| g == group).count();
    let mut touching: BTreeMap<usize, usize> = BTreeMap::new();
    for (data, rows) in usage.used_by.iter().enumerate() {
        if partition[data] != group {
            continue;
        }
        for &(transformation, _) in rows {
            *touching.entry(transformation).or_default() += 1;
        }
    }
    let touched: usize = touching.values().sum();
    (touched as f64, (size * touching.len()) as f64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::usage::{UsageOptions, fixtures};

    #[test]
    fn splitting_unrelated_data_improves_every_metric() {
        let usage = Usage::from_graph(&fixtures::graph(), UsageOptions::default());
        let similarity = usage.similarity_graph(0.1);
        let index = |id: &str| usage.data.iter().position(|d| d == id).unwrap();

        let single = vec![0; usage.data.len()];
        let mut split = vec![0; usage.data.len()];
        split[index("m::Shape/color")] = 1;
        split[index("m::Shape/width")] = 1;
        split[index("m::Shape/unused")] = 2;

        let before = evaluate(&usage, &similarity, &single, 1.0);
        let after = evaluate(&usage, &similarity, &split, 1.0);

        assert!(after.modularity > before.modularity);
        assert!(after.cohesion > before.cohesion);
        assert_eq!(after.groups, 3);
        assert!((group_cohesion(&usage, &split, 0) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn counts_transformations_reaching_across_groups() {
        let usage = Usage::from_graph(&fixtures::graph(), UsageOptions::default());
        let similarity = usage.similarity_graph(0.1);
        let index = |id: &str| usage.data.iter().position(|d| d == id).unwrap();
        let mut partition = vec![0; usage.data.len()];
        partition[index("m::Shape/x")] = 1;

        let metrics = evaluate(&usage, &similarity, &partition, 1.0);

        assert_eq!(metrics.coupling, 2);
    }
}
