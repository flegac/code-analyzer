//! The groups of data before and after the regrouping, and the home of each transformation.

use super::*;

/// Group of each data node today: the type (or module) declaring it.
pub(super) fn current_partition(usage: &Usage) -> Vec<usize> {
    let mut indices: BTreeMap<&str, usize> = BTreeMap::new();
    usage
        .current_group
        .iter()
        .map(|group| {
            let next = indices.len();
            *indices.entry(group.as_str()).or_insert(next)
        })
        .collect()
}

/// Louvain communities, with every unused data node moved to one dedicated group.
pub(super) fn proposed_partition(usage: &Usage, communities: &[usize]) -> Vec<usize> {
    let unused: HashSet<usize> = usage.unused().into_iter().collect();
    let dead_group = communities.iter().max().map_or(0, |max| max + 1);
    let mut partition: Vec<usize> = (0..communities.len())
        .map(|data| {
            if unused.contains(&data) {
                dead_group
            } else {
                communities[data]
            }
        })
        .collect();

    let mut seen: Vec<usize> = Vec::new();
    for group in &mut partition {
        let index = seen.iter().position(|s| s == group).unwrap_or_else(|| {
            seen.push(*group);
            seen.len() - 1
        });
        *group = index;
    }
    partition
}

/// The group a transformation uses most; `None` when it uses no data.
pub(super) fn home_of(usage: &Usage, partition: &[usize], transformation: usize) -> Option<usize> {
    let mut weights: BTreeMap<usize, f64> = BTreeMap::new();
    for &(data, weight) in &usage.uses[transformation] {
        *weights.entry(partition[data]).or_default() += weight;
    }
    weights
        .into_iter()
        .fold(
            None,
            |best: Option<(usize, f64)>, (group, weight)| match best {
                Some((_, best_weight)) if best_weight >= weight => best,
                _ => Some((group, weight)),
            },
        )
        .map(|(group, _)| group)
}
