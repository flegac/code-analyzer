//! The direction of the dependencies between folders: where one import goes against the way the others go.

use std::collections::BTreeMap;

use super::{counted, involved, listed};
use crate::audit::context::Context;
use crate::audit::engine::Findings;
use crate::graph::{Edge, EdgeKind};

/// How many of the imports against the grain a message names.
const NAMED_IMPORTS: usize = 4;
/// The weight of the rarest wrong way is 1, of one that is nearly as common as the right way 0.2.
const FLOOR: f64 = 0.2;

/// Sibling folders, with the folder that holds both (none at the top), the one sorting first, then the other.
type Siblings = (Option<usize>, usize, usize);

#[derive(Default)]
struct Way<'g> {
    uses: u32,
    imports: Vec<&'g Edge>,
}

/// The two ways of the imports between two sibling folders: from the first to the second, then back.
#[derive(Default)]
struct Traffic<'g> {
    forward: Way<'g>,
    backward: Way<'g>,
}

pub fn against_the_grain(context: &Context<'_>, found: &mut Findings<'_>) {
    for (&(_, first, second), traffic) in &traffic_between_folders(context) {
        let (against, along, from, to) = if traffic.forward.uses >= traffic.backward.uses {
            (&traffic.backward, &traffic.forward, second, first)
        } else {
            (&traffic.forward, &traffic.backward, first, second)
        };
        if against.uses == 0 || against.uses == along.uses {
            continue;
        }
        let share = f64::from(against.uses) / f64::from(against.uses + along.uses);
        let weight = FLOOR + (1.0 - FLOOR) * (1.0 - 2.0 * share);
        let (from_name, to_name) = (context.short(from), context.short(to));
        let moved: Vec<String> = against
            .imports
            .iter()
            .map(|edge| import_text(context, edge))
            .collect();
        found.node(
            context,
            from,
            weight,
            format!(
                "{} from `{from_name}` to `{to_name}`, while {} go from `{to_name}` to `{from_name}`. Imports to move: {}.",
                counted(against.uses as usize, "import"),
                along.uses,
                listed(&moved, NAMED_IMPORTS),
            ),
            vec![involved(
                &context.node(to).id,
                "imported against the main direction",
            )],
        );
        for edge in &against.imports {
            found.link(
                &edge.source,
                &edge.target,
                "imports",
                weight,
                format!(
                    "goes against the main direction between its folders ({} the other way)",
                    along.uses
                ),
            );
        }
    }
}

/// The imports between files of two folders side by side, by pair of folders.
fn traffic_between_folders<'g>(context: &'g Context<'_>) -> BTreeMap<Siblings, Traffic<'g>> {
    let mut pairs: BTreeMap<Siblings, Traffic<'g>> = BTreeMap::new();
    for edge in context.uses().filter(|edge| edge.kind == EdgeKind::Imports) {
        let (Some(source), Some(target)) = (
            context.position(&edge.source),
            context.position(&edge.target),
        ) else {
            continue;
        };
        let Some((scope, from, to)) = context.siblings_between(source, target) else {
            continue;
        };
        let forward = context.node(from).id < context.node(to).id;
        let (first, second) = if forward { (from, to) } else { (to, from) };
        let traffic = pairs.entry((scope, first, second)).or_default();
        let way = if forward {
            &mut traffic.forward
        } else {
            &mut traffic.backward
        };
        way.uses += edge.count;
        way.imports.push(edge);
    }
    pairs
}

fn import_text(context: &Context<'_>, edge: &Edge) -> String {
    let short = |id: &str| {
        context
            .position(id)
            .map_or_else(|| id.to_owned(), |node| context.short(node))
    };
    format!("{} → {}", short(&edge.source), short(&edge.target))
}
