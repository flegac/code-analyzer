//! The architecture: who depends on whom between folders, files and types, and how big the parts are.

use std::collections::{BTreeSet, HashMap, HashSet};

use super::ramp;
use crate::audit::engine::{FnRule, Rule};
use crate::audit::report::AppliesTo;
use crate::audit::scc::strongly_connected;
use crate::graph::EdgeKind::{Extends, Imports};
use crate::graph::NodeKind;

pub fn rules() -> Vec<Box<dyn Rule>> {
    let list = vec![
        FnRule {
            code: "ARC001",
            title: "Import cycle",
            summary: "Files or folders that import one another, directly or through others.",
            why: "Parts in a cycle cannot be understood, tested or changed one without the others: they are one part in disguise.",
            weight: "A cycle of two 0.6, each further member adds 0.1 (1 at five). Every import inside the cycle is 1.",
            needs: "Imports in the graph.",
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
                        .out(nodes[place], &[Imports])
                        .filter_map(|edge| context.position(&edge.target))
                        .filter_map(|target| at.get(&target).copied())
                        .collect()
                };
                for group in strongly_connected(nodes.len(), &successors) {
                    if group.len() < 2 {
                        continue;
                    }
                    let members: HashSet<usize> = group.iter().map(|&place| nodes[place]).collect();
                    let weight = (0.6 + 0.1 * (group.len() as f64 - 2.0)).min(1.0);
                    for &node in &members {
                        found.node(
                            context,
                            node,
                            weight,
                            format!("in an import cycle of {}", group.len()),
                        );
                    }
                    for &node in &members {
                        for edge in context.out(node, &[Imports]) {
                            if context
                                .position(&edge.target)
                                .is_some_and(|target| members.contains(&target))
                            {
                                found.link(
                                    &edge.source,
                                    &edge.target,
                                    "imports",
                                    1.0,
                                    "closes an import cycle",
                                );
                            }
                        }
                    }
                }
            },
        },
        FnRule {
            code: "ARC002",
            title: "Part that holds too much",
            summary: "A folder or file with many members, or a type with many fields and methods.",
            why: "A part that big has several jobs: it is hard to read and every change touches it.",
            weight: "Files and folders: up to 20 members 0, 80 or more 1. Types: up to 15 members 0, 55 or more 1.",
            needs: "The members of the part in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes() {
                    let held = context.held(node) as f64;
                    match context.kind(node) {
                        NodeKind::Package | NodeKind::Module if held > 20.0 => found.node(
                            context,
                            node,
                            ramp(held, 20.0, 80.0),
                            format!("holds {held} members"),
                        ),
                        NodeKind::Class | NodeKind::Interface | NodeKind::Enum if held > 15.0 => {
                            found.node(
                                context,
                                node,
                                ramp(held, 15.0, 55.0),
                                format!("holds {held} members"),
                            )
                        }
                        _ => {}
                    }
                }
            },
        },
        FnRule {
            code: "ARC003",
            title: "Deep inheritance",
            summary: "A type that extends a type that extends a type, four levels or more.",
            why: "Each level hides behaviour in a parent: deep chains are brittle and hard to follow.",
            weight: "Three levels 0, four 0.25, seven or more 1; the links of the chain weigh the same.",
            needs: "Inheritance in the graph.",
            applies_to: AppliesTo::Both,
            run: |context, found| {
                let mut depth: HashMap<usize, usize> = HashMap::new();
                for node in context.nodes() {
                    let levels = depth_of(context, node, &mut depth, &mut Vec::new());
                    if levels < 4 {
                        continue;
                    }
                    let weight = ramp(levels as f64, 3.0, 7.0);
                    found.node(
                        context,
                        node,
                        weight,
                        format!("{levels} levels of inheritance"),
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
            },
        },
        FnRule {
            code: "ARC004",
            title: "Imports a lot",
            summary: "A file that imports many other files.",
            why: "It depends on much of the code base: any change anywhere may reach it.",
            weight: "Up to 12 imports 0, 42 or more 1.",
            needs: "Imports in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes() {
                    let imported: BTreeSet<&str> = context
                        .out(node, &[Imports])
                        .map(|edge| edge.target.as_str())
                        .collect();
                    if imported.len() > 12 {
                        found.node(
                            context,
                            node,
                            ramp(imported.len() as f64, 12.0, 42.0),
                            format!("imports {} parts", imported.len()),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "ARC005",
            title: "Imported everywhere",
            summary: "A file that very many files import.",
            why: "Everything depends on it, so it cannot change freely. Often legitimate (a utility), hence the low ceiling.",
            weight: "Up to 20 importers 0, at most 0.5 (from 80).",
            needs: "Imports in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes() {
                    let importers: BTreeSet<&str> = context
                        .inn(node, &[Imports])
                        .map(|edge| edge.source.as_str())
                        .collect();
                    if importers.len() > 20 {
                        found.node(
                            context,
                            node,
                            0.5 * ramp(importers.len() as f64, 20.0, 80.0),
                            format!("imported by {} parts", importers.len()),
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

/// Levels of `extends` above a type, itself included; a loop counts as no further level.
fn depth_of(
    context: &crate::audit::context::Context<'_>,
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
