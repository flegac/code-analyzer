//! Data and the operations that use it belong together: what reaches across, or has no owner, is wrong.

use std::collections::BTreeSet;

use super::ramp;
use crate::audit::engine::{FnRule, Rule};
use crate::audit::report::AppliesTo;
use crate::graph::EdgeKind::{Calls, Reads, Writes};

pub fn rules() -> Vec<Box<dyn Rule>> {
    let list = vec![
        FnRule {
            code: "DOP001",
            title: "Data of another cluster",
            summary: "An operation reads or writes data that sits in another cluster than its own.",
            why: "Data and the operations that use it should be gathered. An operation reaching into another cluster for its data is probably in the wrong place, or the data is.",
            weight: "A read counts 0.6, a write 0.9: changing what belongs to another cluster is worse than looking at it.",
            needs: "Reads and writes in the graph.",
            applies_to: AppliesTo::Links,
            run: |context, found| {
                for edge in context.uses() {
                    if edge.kind != Reads && edge.kind != Writes {
                        continue;
                    }
                    let (Some(user), Some(owner)) = (
                        context.position(&edge.source),
                        context.position(&edge.target),
                    ) else {
                        continue;
                    };
                    if !context.is_operation(user) || !context.is_data(owner) {
                        continue;
                    }
                    let (Some(from), Some(to)) = (context.cluster(user), context.cluster(owner))
                    else {
                        continue;
                    };
                    if from != to {
                        let (weight, verb) = if edge.kind == Writes {
                            (0.9, "writes")
                        } else {
                            (0.6, "reads")
                        };
                        found.link(
                            &edge.source,
                            &edge.target,
                            edge.kind.name(),
                            weight,
                            format!("{verb} data of cluster c{to} from cluster c{from}"),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "DOP002",
            title: "Call across clusters",
            summary: "An operation calls an operation of another cluster.",
            why: "Some calls between clusters are the very reason there are several. Many of them tell that the clusters are cut in the wrong place. Mild on its own.",
            weight: "Always 0.25.",
            needs: "Calls in the graph.",
            applies_to: AppliesTo::Links,
            run: |context, found| {
                for edge in context.uses() {
                    if edge.kind != Calls {
                        continue;
                    }
                    let (Some(source), Some(target)) = (
                        context.position(&edge.source),
                        context.position(&edge.target),
                    ) else {
                        continue;
                    };
                    if let (Some(from), Some(to)) =
                        (context.cluster(source), context.cluster(target))
                        && from != to
                    {
                        found.link(
                            &edge.source,
                            &edge.target,
                            "calls",
                            0.25,
                            format!("calls from cluster c{from} to cluster c{to}"),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "DOP003",
            title: "Written from many places",
            summary: "A piece of data is written by several operations.",
            why: "Shared mutable data is where bugs hide: nobody owns it, and any writer can break what the others expect.",
            weight: "Two writers 0.25, three 0.5, five or more 1.",
            needs: "Writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes().filter(|&node| context.is_data(node)) {
                    let writers: BTreeSet<&str> = context
                        .inn(node, &[Writes])
                        .map(|edge| edge.source.as_str())
                        .collect();
                    if writers.len() >= 2 {
                        found.node(
                            context,
                            node,
                            ramp(writers.len() as f64, 1.0, 5.0),
                            format!("{} operations write it", writers.len()),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "DOP004",
            title: "Written from several clusters",
            summary: "The operations that write a piece of data are in different clusters.",
            why: "Data with writers in several clusters has no home: it is the glue between parts that should not know each other.",
            weight: "Two clusters 0.5, three or more 1.",
            needs: "Writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes().filter(|&node| context.is_data(node)) {
                    let clusters: BTreeSet<usize> = context
                        .inn(node, &[Writes])
                        .filter_map(|edge| context.position(&edge.source))
                        .filter_map(|writer| context.cluster(writer))
                        .collect();
                    if clusters.len() >= 2 {
                        found.node(
                            context,
                            node,
                            ramp(clusters.len() as f64, 1.0, 3.0),
                            format!("written from {} clusters", clusters.len()),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "DOP005",
            title: "Data nobody reads",
            summary: "A piece of data is written but never read, or neither read nor written.",
            why: "Data that is never read is dead weight, or a read that went missing.",
            weight: "Written and never read 0.6; not used at all 0.4.",
            needs: "Reads and writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes().filter(|&node| context.is_data(node)) {
                    if context.inn(node, &[Reads]).next().is_some() {
                        continue;
                    }
                    if context.inn(node, &[Writes]).next().is_some() {
                        found.node(context, node, 0.6, "written, never read");
                    } else {
                        found.node(context, node, 0.4, "neither read nor written");
                    }
                }
            },
        },
        FnRule {
            code: "DOP006",
            title: "Operation touching a lot of data",
            summary: "An operation reads or writes many different pieces of data.",
            why: "An operation that needs that much data does too much, or the data should be one thing.",
            weight: "Up to 10 pieces of data 0; 40 or more 1.",
            needs: "Reads and writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes().filter(|&node| context.is_operation(node)) {
                    let data: BTreeSet<&str> = context
                        .out(node, &[Reads, Writes])
                        .map(|edge| edge.target.as_str())
                        .collect();
                    if data.len() > 10 {
                        found.node(
                            context,
                            node,
                            ramp(data.len() as f64, 10.0, 40.0),
                            format!("touches {} pieces of data", data.len()),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "DOP007",
            title: "Operation spread over clusters",
            summary: "An operation uses data from three clusters or more.",
            why: "It stands between parts that are meant to be apart: it knows too much about the whole.",
            weight: "Three clusters 0.25, six or more 1.",
            needs: "Reads and writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes().filter(|&node| context.is_operation(node)) {
                    let clusters: BTreeSet<usize> = context
                        .out(node, &[Reads, Writes])
                        .filter_map(|edge| context.position(&edge.target))
                        .filter_map(|data| context.cluster(data))
                        .collect();
                    if clusters.len() >= 3 {
                        found.node(
                            context,
                            node,
                            ramp(clusters.len() as f64, 2.0, 6.0),
                            format!("uses data of {} clusters", clusters.len()),
                        );
                    }
                }
            },
        },
        FnRule {
            code: "DOP008",
            title: "Operation nobody calls",
            summary: "An operation that no one calls and that touches no data.",
            why: "Code that does nothing and is not used. It may be an entry point, hence the low weight.",
            weight: "Always 0.3.",
            needs: "Calls, reads and writes in the graph.",
            applies_to: AppliesTo::Nodes,
            run: |context, found| {
                for node in context.nodes().filter(|&node| context.is_operation(node)) {
                    if context.inn(node, &[Calls]).next().is_none()
                        && context.out(node, &[Reads, Writes]).next().is_none()
                    {
                        found.node(context, node, 0.3, "no caller, no data");
                    }
                }
            },
        },
    ];
    list.into_iter()
        .map(|rule| Box::new(rule) as Box<dyn Rule>)
        .collect()
}
