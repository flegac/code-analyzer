//! Files that import one another.

use super::{counted, involved};
use crate::audit::context::Context;
use crate::audit::scc::strongly_connected;
use crate::graph::EdgeKind::Imports;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

pub(super) fn import_cycles(context: &Context<'_>, found: &mut crate::audit::engine::Findings<'_>) {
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
pub(super) fn shortest_loop(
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
