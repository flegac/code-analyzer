//! Chains of inheritance that go too deep.

use super::{involved, ramp};
use crate::audit::context::Context;
use crate::graph::EdgeKind::Extends;
use std::collections::HashMap;

pub(super) fn deep_inheritance(
    context: &Context<'_>,
    found: &mut crate::audit::engine::Findings<'_>,
) {
    let mut depth: HashMap<usize, usize> = HashMap::new();
    for node in context.nodes() {
        let levels = depth_of(context, node, &mut depth, &mut Vec::new());
        if levels < 4 {
            continue;
        }
        let weight = ramp(levels as f64, 3.0, 7.0);
        let chain = chain_of(context, node, &depth);
        let text = chain
            .iter()
            .map(|&link| format!("`{}`", context.short(link)))
            .collect::<Vec<_>>()
            .join(" → ");
        found.node(
            context,
            node,
            weight,
            format!("{levels} levels of inheritance: {text}."),
            chain
                .iter()
                .skip(1)
                .enumerate()
                .map(|(level, &parent)| {
                    involved(&context.node(parent).id, format!("parent {}", level + 1))
                })
                .collect(),
        );
        for edge in context.out(node, &[Extends]) {
            found.link(
                &edge.source,
                &edge.target,
                "extends",
                weight,
                "part of a deep chain",
            );
        }
    }
}

/// The type and, step by step, its parent of the deepest chain.
pub(super) fn chain_of(
    context: &Context<'_>,
    node: usize,
    depth: &HashMap<usize, usize>,
) -> Vec<usize> {
    let mut chain = vec![node];
    let mut current = node;
    while let Some(parent) = context
        .out(current, &[Extends])
        .filter_map(|edge| context.position(&edge.target))
        .filter(|parent| !chain.contains(parent))
        .max_by_key(|parent| depth.get(parent).copied().unwrap_or(0))
    {
        chain.push(parent);
        current = parent;
    }
    chain
}

/// Levels of `extends` above a type, itself included; a loop counts as no further level.
pub(super) fn depth_of(
    context: &Context<'_>,
    node: usize,
    known: &mut HashMap<usize, usize>,
    path: &mut Vec<usize>,
) -> usize {
    if let Some(&levels) = known.get(&node) {
        return levels;
    }
    if path.contains(&node) {
        return 0;
    }
    path.push(node);
    let parents: Vec<usize> = context
        .out(node, &[Extends])
        .filter_map(|edge| context.position(&edge.target))
        .collect();
    let above = parents
        .into_iter()
        .map(|parent| depth_of(context, parent, known, path))
        .max()
        .unwrap_or(0);
    path.pop();
    let levels = 1 + above;
    known.insert(node, levels);
    levels
}
