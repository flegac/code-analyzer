//! The architecture: who depends on whom between files, and how big the parts are.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};

use super::direction::against_the_grain;
use super::{counted, involved, listed, ramp};
use crate::audit::context::Context;
use crate::audit::engine::{FnRule, Rule};
use crate::audit::louvain::WeightedGraph;
use crate::audit::report::AppliesTo;
use crate::audit::scc::strongly_connected;
use crate::graph::EdgeKind::{Calls, Extends, Imports, Reads, Writes};
use crate::graph::NodeKind;

/// Members of a part that use one another less than they use the rest are listed as groups, up to this many names.
const GROUP_NAMES: usize = 6;

pub fn rules() -> Vec<Box<dyn Rule>> {
    let list = vec![
        FnRule {
            code: "ARC001",
            title: "Import cycle",
            summary: "Files that import one another, directly or through others. A folder and what it holds are not counted.",
            why: "Parts in a cycle cannot be understood, tested or changed one without the others: they are one part in disguise.",
            weight: "A cycle of two files 0.6, each further file adds 0.1 (1 at five).",
            needs: "Imports in the graph.",
            fix: "Cut the loop at the import named as the cheapest: move what both sides need into a third file, or make one side depend on an interface instead.",
            ignore: "Almost never: a loop between files is a real dependency in both ways.",
            applies_to: AppliesTo::Both,
            run: import_cycles,
        },
        FnRule {
            code: "ARC002",
            title: "Part that holds too much",
            summary: "A folder or file with many members, or a type with many fields and methods.",
            why: "A part that big has several jobs: it is hard to read and every change touches it.",
            weight: "Files and folders: up to 20 members 0, 80 or more 1. Types: up to 15 members 0, 55 or more 1.",
            needs: "The members of the part in the graph.",
            fix: "Split it along the groups of members that hardly use one another (listed when there are some), each group becoming its own type or file.",
            ignore: "A plain data type with many fields, or a file of independent small helpers.",
            applies_to: AppliesTo::Nodes,
            run: holds_too_much,
        },
        FnRule {
            code: "ARC003",
            title: "Deep inheritance",
            summary: "A type that extends a type that extends a type, four levels or more.",
            why: "Each level hides behaviour in a parent: deep chains are brittle and hard to follow.",
            weight: "Three levels 0, four 0.25, seven or more 1; the links of the chain weigh the same.",
            needs: "Inheritance in the graph.",
            fix: "Replace a level of the chain by composition, or flatten it.",
            ignore: "A chain imposed by a framework.",
            applies_to: AppliesTo::Both,
            run: deep_inheritance,
        },
        FnRule {
            code: "ARC004",
            title: "Imports a lot",
            summary: "A file that imports many other files.",
            why: "It depends on much of the code base: any change anywhere may reach it.",
            weight: "Up to 12 imports 0, 42 or more 1.",
            needs: "Imports in the graph.",
            fix: "Split the file by job so that each part imports one area, or put a facade in front of the area it reaches into.",
            ignore: "The root that wires the application together.",
            applies_to: AppliesTo::Nodes,
            run: imports_a_lot,
        },
        FnRule {
            code: "ARC005",
            title: "Import against the main direction",
            summary: "An import from a folder to a folder beside it, when most imports between the two go the other way.",
            why: "Folders that depend on one another in both ways cannot be told apart from one: the rare way is the one that ties them together.",
            weight: "0.2 when the way is almost as common as the other, up to 1 when it is the rarest (0.2 + 0.8 × (1 − 2 × the share of the imports that go that way)). An even split has no wrong way and is not reported.",
            needs: "Imports in the graph, and the folders that hold the files.",
            fix: "Move the file, or the part of it that is imported, so that the dependency goes the way of the others; or move what both folders need into a folder below them both.",
            ignore: "Two folders that are two halves of one thing, where neither is meant to sit above the other.",
            applies_to: AppliesTo::Both,
            run: against_the_grain,
        },
        FnRule {
            code: "ARC006",
            title: "Large file",
            summary: "A file with many lines.",
            why: "A long file has several jobs and cannot be read at a glance: every change risks touching something unrelated.",
            weight: "Up to 200 lines 0, 1000 lines or more 1, a straight line between.",
            needs: "The lines of the files in the graph.",
            fix: "Split it along its largest members (listed), each part becoming a file of its own with one job.",
            ignore: "Generated code, or a file that is one table of data.",
            applies_to: AppliesTo::Nodes,
            run: large_files,
        },
    ];
    list.into_iter()
        .map(|rule| Box::new(rule) as Box<dyn Rule>)
        .collect()
}

/// Lines up to which a file is fine, and from which it is the worst.
const FILE_LINES: (f64, f64) = (200.0, 1000.0);

fn large_files(context: &Context<'_>, found: &mut crate::audit::engine::Findings<'_>) {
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

fn import_cycles(context: &Context<'_>, found: &mut crate::audit::engine::Findings<'_>) {
    let nodes: Vec<usize> = context.nodes().collect();
    let at: HashMap<usize, usize> = nodes
        .iter()
        .enumerate()
        .map(|(place, &node)| (node, place))
        .collect();
    let imported = |node: usize| -> Vec<(usize, u32)> {
        let mut files: BTreeMap<usize, u32> = BTreeMap::new();
        for edge in context.out(node, &[Imports]) {
            let Some(target) = context.position(&edge.target) else {
                continue;
            };
            let file = context.file_of(target).unwrap_or(target);
            if file != node && at.contains_key(&file) && !context.nested(node, file) {
                *files.entry(file).or_insert(0) += edge.count;
            }
        }
        files.into_iter().collect()
    };
    let successors = |place: usize| -> Vec<usize> {
        imported(nodes[place])
            .into_iter()
            .map(|(target, _)| at[&target])
            .collect()
    };
    for group in strongly_connected(nodes.len(), &successors) {
        if group.len() < 2 {
            continue;
        }
        let mut members: Vec<usize> = group.iter().map(|&place| nodes[place]).collect();
        members.sort_by(|&a, &b| context.node(a).id.cmp(&context.node(b).id));
        let set: HashSet<usize> = members.iter().copied().collect();
        let start = members[0];
        let shortest = shortest_loop(start, &set, &imported);
        let cheapest = members
            .iter()
            .flat_map(|&source| {
                imported(source)
                    .into_iter()
                    .filter(|(target, _)| set.contains(target))
                    .map(move |(target, count)| (source, target, count))
            })
            .min_by_key(|&(source, target, count)| {
                (
                    count,
                    context.node(source).id.clone(),
                    context.node(target).id.clone(),
                )
            });
        let loop_text = shortest
            .iter()
            .chain(shortest.first())
            .map(|&node| format!("`{}`", context.short(node)))
            .collect::<Vec<_>>()
            .join(" → ");
        let mut message = format!(
            "{} import one another. Shortest loop: {loop_text}.",
            counted(members.len(), "file")
        );
        if let Some((source, target, count)) = cheapest {
            message.push_str(&format!(
                " Cheapest import to cut: `{}` → `{}` ({}).",
                context.short(source),
                context.short(target),
                counted(count as usize, "use")
            ));
        }
        let weight = (0.6 + 0.1 * (members.len() as f64 - 2.0)).min(1.0);
        found.node(
            context,
            start,
            weight,
            message,
            members
                .iter()
                .map(|&member| involved(&context.node(member).id, "in the cycle"))
                .collect(),
        );
        for (&from, &to) in shortest.iter().zip(shortest.iter().cycle().skip(1)) {
            found.link(
                &context.node(from).id,
                &context.node(to).id,
                "imports",
                1.0,
                "part of the shortest import loop",
            );
        }
    }
}

/// The shortest way back to `start` through `members`, `start` first.
fn shortest_loop(
    start: usize,
    members: &HashSet<usize>,
    imported: &impl Fn(usize) -> Vec<(usize, u32)>,
) -> Vec<usize> {
    let mut came_from: HashMap<usize, usize> = HashMap::new();
    let mut queue = VecDeque::from([start]);
    while let Some(node) = queue.pop_front() {
        let mut next: Vec<usize> = imported(node)
            .into_iter()
            .map(|(target, _)| target)
            .filter(|target| members.contains(target))
            .collect();
        next.sort_unstable();
        for target in next {
            if target == start {
                let mut path = vec![node];
                while let Some(&before) = path.last().and_then(|last| came_from.get(last)) {
                    path.push(before);
                }
                path.reverse();
                return path;
            }
            if target != start && !came_from.contains_key(&target) {
                came_from.insert(target, node);
                queue.push_back(target);
            }
        }
    }
    vec![start]
}

fn holds_too_much(context: &Context<'_>, found: &mut crate::audit::engine::Findings<'_>) {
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

fn names(context: &Context<'_>, group: &[usize]) -> Vec<String> {
    group
        .iter()
        .map(|&member| context.node(member).name.clone())
        .collect()
}

/// The members that use one another more than the others (at least three each), the biggest group first.
fn groups_of(context: &Context<'_>, members: &[usize]) -> Vec<Vec<usize>> {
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

fn deep_inheritance(context: &Context<'_>, found: &mut crate::audit::engine::Findings<'_>) {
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
fn chain_of(context: &Context<'_>, node: usize, depth: &HashMap<usize, usize>) -> Vec<usize> {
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

fn imports_a_lot(context: &Context<'_>, found: &mut crate::audit::engine::Findings<'_>) {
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

/// Levels of `extends` above a type, itself included; a loop counts as no further level.
fn depth_of(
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
