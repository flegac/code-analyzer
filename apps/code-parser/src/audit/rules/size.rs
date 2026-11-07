//! Parts that are too big, hold too much or import too much.

use super::{counted, involved, listed, ramp};
use crate::audit::context::Context;
use crate::audit::louvain::WeightedGraph;
use crate::graph::EdgeKind::{Calls, Imports, Reads, Writes};
use crate::graph::NodeKind;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Members of a part that use one another less than they use the rest are listed as groups, up to this many names.
pub(super) const GROUP_NAMES: usize = 6;

/// Lines up to which a file is fine, and from which it is the worst.
pub(super) const FILE_LINES: (f64, f64) = (200.0, 1000.0);

pub(super) fn large_files(context: &Context<'_>, found: &mut crate::audit::engine::Findings<'_>) {
    for node in context
        .nodes()
        .filter(|&node| context.kind(node) == NodeKind::Module)
    {
        let lines = f64::from(context.lines(node));
        if lines <= FILE_LINES.0 {
            continue;
        }
        let mut biggest: Vec<usize> = context.members(node).to_vec();
        biggest.sort_by_key(|&member| std::cmp::Reverse(context.lines(member)));
        let involves = biggest
            .into_iter()
            .take(3)
            .filter(|&member| context.lines(member) > 1)
            .map(|member| {
                involved(
                    &context.node(member).id,
                    format!(
                        "one of the largest members ({} lines)",
                        context.lines(member)
                    ),
                )
            })
            .collect();
        found.node(
            context,
            node,
            ramp(lines, FILE_LINES.0, FILE_LINES.1),
            format!("is {lines} lines long."),
            involves,
        );
    }
}

pub(super) fn holds_too_much(
    context: &Context<'_>,
    found: &mut crate::audit::engine::Findings<'_>,
) {
    for node in context.nodes() {
        let held = context.members(node).len() as f64;
        let weight = match context.kind(node) {
            NodeKind::Package | NodeKind::Module if held > 20.0 => ramp(held, 20.0, 80.0),
            NodeKind::Class | NodeKind::Interface | NodeKind::Enum if held > 15.0 => {
                ramp(held, 15.0, 55.0)
            }
            _ => continue,
        };
        let members = context.members(node);
        let mut kinds: BTreeMap<String, usize> = BTreeMap::new();
        for &member in members {
            *kinds
                .entry(format!("{:?}", context.kind(member)).to_lowercase())
                .or_insert(0) += 1;
        }
        let makeup = kinds
            .iter()
            .map(|(kind, count)| counted(*count, kind))
            .collect::<Vec<_>>()
            .join(", ");
        let mut message = format!("holds {held} members: {makeup}.");
        let groups = groups_of(context, members);
        if groups.len() >= 2 {
            message.push_str(&format!(
                " Its members form {} groups that hardly use one another: {}.",
                groups.len(),
                groups
                    .iter()
                    .map(|group| {
                        format!(
                            "({}: {})",
                            group.len(),
                            listed(&names(context, group), GROUP_NAMES)
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(" ")
            ));
        }
        let mut biggest: Vec<usize> = members.to_vec();
        biggest.sort_by_key(|&member| std::cmp::Reverse(context.lines(member)));
        let involves = biggest
            .into_iter()
            .take(3)
            .filter(|&member| context.lines(member) > 1)
            .map(|member| {
                involved(
                    &context.node(member).id,
                    format!(
                        "one of the largest members ({} lines)",
                        context.lines(member)
                    ),
                )
            })
            .collect();
        found.node(context, node, weight, message, involves);
    }
}

pub(super) fn names(context: &Context<'_>, group: &[usize]) -> Vec<String> {
    group
        .iter()
        .map(|&member| context.node(member).name.clone())
        .collect()
}

/// The members that use one another more than the others (at least three each), the biggest group first.
pub(super) fn groups_of(context: &Context<'_>, members: &[usize]) -> Vec<Vec<usize>> {
    let at: HashMap<usize, usize> = members
        .iter()
        .enumerate()
        .map(|(place, &member)| (member, place))
        .collect();
    let mut graph = WeightedGraph::new(members.len());
    for &member in members {
        for edge in context.out(member, &[Calls, Reads, Writes]) {
            if let Some(&target) = context
                .position(&edge.target)
                .as_ref()
                .and_then(|t| at.get(t))
            {
                graph.add_edge(at[&member], target, f64::from(edge.count));
            }
        }
    }
    let partition = graph.communities(1.0);
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (place, community) in partition.into_iter().enumerate() {
        groups.entry(community).or_default().push(members[place]);
    }
    let mut kept: Vec<Vec<usize>> = groups
        .into_values()
        .filter(|group| group.len() >= 3)
        .collect();
    kept.sort_by_key(|group| std::cmp::Reverse(group.len()));
    kept.truncate(4);
    kept
}

pub(super) fn imports_a_lot(context: &Context<'_>, found: &mut crate::audit::engine::Findings<'_>) {
    for node in context.nodes() {
        let imported: BTreeSet<usize> = context
            .out(node, &[Imports])
            .filter_map(|edge| context.position(&edge.target))
            .map(|target| context.file_of(target).unwrap_or(target))
            .filter(|&file| file != node && !context.nested(node, file))
            .collect();
        if imported.len() <= 12 {
            continue;
        }
        let mut areas: BTreeMap<String, usize> = BTreeMap::new();
        for &target in &imported {
            let area = context
                .node(target)
                .parent
                .clone()
                .unwrap_or_else(|| context.node(target).id.clone());
            *areas.entry(area).or_insert(0) += 1;
        }
        let mut areas: Vec<(String, usize)> = areas.into_iter().collect();
        areas.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
        let spread = areas
            .iter()
            .take(5)
            .map(|(area, count)| format!("{count} in `{area}`"))
            .collect::<Vec<_>>()
            .join(", ");
        let more = areas.len().saturating_sub(5);
        found.node(
            context,
            node,
            ramp(imported.len() as f64, 12.0, 42.0),
            format!(
                "imports {} files: {spread}{}.",
                imported.len(),
                if more > 0 {
                    format!(" and {more} more folders")
                } else {
                    String::new()
                }
            ),
            Vec::new(),
        );
    }
}
