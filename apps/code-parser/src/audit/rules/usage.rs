//! Who uses whom: what everything leans on, what leans on everything, and what nothing uses.

use std::collections::{BTreeSet, HashMap, HashSet};

use super::ramp;
use crate::audit::engine::{FnRule, Rule};
use crate::audit::report::AppliesTo;
use crate::audit::scc::strongly_connected;
use crate::graph::EdgeKind::Calls;
use crate::graph::NodeKind;

pub fn rules() -> Vec<Box<dyn Rule>> {
    let list = vec![
        FnRule {
            code: "USE001",
            title: "Used by very many",
            summary: "A node that many different nodes use.",
            why: "Everything depends on it: a change to it, or a bug in it, reaches everywhere.",
            weight: "Up to 8 users 0, 40 or more 1.",
            needs: "Calls, reads and writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes() {
                    let users: BTreeSet<&str> = context
                        .inn(node, &[])
                        .map(|edge| edge.source.as_str())
                        .collect();
                    if users.len() > 8 {
                        found.node(
                            context,
                            node,
                            ramp(users.len() as f64, 8.0, 40.0),
                            format!("used by {} nodes", users.len()),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "USE002",
            title: "Uses very many",
            summary: "A node that uses many different nodes.",
            why: "It is coupled to much of the code: it breaks whenever any of them changes, and it probably does several things.",
            weight: "Up to 15 used nodes 0, 50 or more 1.",
            needs: "Calls, reads and writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes() {
                    let used: BTreeSet<&str> = context
                        .out(node, &[])
                        .map(|edge| edge.target.as_str())
                        .collect();
                    if used.len() > 15 {
                        found.node(
                            context,
                            node,
                            ramp(used.len() as f64, 15.0, 50.0),
                            format!("uses {} nodes", used.len()),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "USE003",
            title: "Nothing uses it",
            summary: "Code or data that no other node uses.",
            why: "Dead code costs reading and maintenance. It may be an entry point, hence the low weight.",
            weight: "Always 0.35.",
            needs: "Calls, reads and writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes() {
                    if context.is_structure(node) || context.kind(node) == NodeKind::Symbol {
                        continue;
                    }
                    if context.inn(node, &[]).next().is_none() {
                        found.node(context, node, 0.35, "no node uses it");
                    }
                }
            },
        },
        FnRule {
            code: "USE004",
            title: "Calls in a cycle",
            summary: "Operations that call one another, directly or through others.",
            why: "Mutual dependency: the operations cannot be understood or changed apart. Recursion is a cycle of one and is left alone.",
            weight: "A cycle of two 0.5, each further member adds 0.05 (0.9 at most). Every call inside the cycle is 0.6.",
            needs: "Calls in the graph.",
            applies_to: AppliesTo::Both,
            run: |context, found| {
                let nodes: Vec<usize> = context.nodes().collect();
                let at: HashMap<usize, usize> = nodes
                    .iter()
                    .enumerate()
                    .map(|(place, &node)| (node, place))
                    .collect();
                let successors = |place: usize| -> Vec<usize> {
                    context
                        .out(nodes[place], &[Calls])
                        .filter_map(|edge| context.position(&edge.target))
                        .filter_map(|target| at.get(&target).copied())
                        .collect()
                };
                for group in strongly_connected(nodes.len(), &successors) {
                    if group.len() < 2 {
                        continue;
                    }
                    let members: HashSet<usize> = group.iter().map(|&place| nodes[place]).collect();
                    let weight = (0.5 + 0.05 * (group.len() as f64 - 2.0)).min(0.9);
                    for &node in &members {
                        found.node(
                            context,
                            node,
                            weight,
                            format!("in a cycle of {} calls", group.len()),
                        );
                        for edge in context.out(node, &[Calls]) {
                            if context
                                .position(&edge.target)
                                .is_some_and(|target| members.contains(&target))
                            {
                                found.link(
                                    &edge.source,
                                    &edge.target,
                                    "calls",
                                    0.6,
                                    "closes a cycle of calls",
                                );
                            }
                        }
                    }
                }
            },
        },
        FnRule {
            code: "USE005",
            title: "Heavy link",
            summary: "A single node uses another a great many times.",
            why: "Tight coupling: the two are really one thing, or the user is doing the used one's work.",
            weight: "Up to 10 uses 0, 50 or more 1.",
            needs: "Calls, reads and writes in the graph.",
            applies_to: AppliesTo::Links,
            run: |context, found| {
                for edge in context.uses() {
                    if edge.count > 10 {
                        found.link(
                            &edge.source,
                            &edge.target,
                            edge.kind.name(),
                            ramp(f64::from(edge.count), 10.0, 50.0),
                            format!("used {} times", edge.count),
                        );
                    }
                }
            },
        },
    ];
    list.into_iter()
        .map(|rule| Box::new(rule) as Box<dyn Rule>)
        .collect()
}
