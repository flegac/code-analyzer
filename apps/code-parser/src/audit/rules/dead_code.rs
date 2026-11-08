//! Code nobody reaches: what no used code of the project uses, however it is reached. The graph misses some uses (a function
//! given as a value, a class handed to a framework), so a name written anywhere else in the code counts as used.

use std::collections::BTreeMap;

use super::{counted, involved, listed, ramp};
use crate::audit::context::Context;
use crate::audit::engine::{Findings, FnRule, Rule};
use crate::audit::report::AppliesTo;

mod reach;
use crate::graph::NodeKind;
use reach::{Reach, reach};

/// Names given in a sentence.
const NAMES: usize = 6;
/// Lines of dead code from which the weight is the highest.
const BIG: f64 = 80.0;
pub fn rules() -> Vec<Box<dyn Rule>> {
    let list = vec![
        FnRule {
            code: "DEAD001",
            title: "Unused code",
            summary: "A function, method, field, variable, constant or type that nothing else in the project uses.",
            why: "Code nobody uses still has to be read, kept compiling and kept in step with the rest, and it hides what the live code does.",
            weight: "One line 0.2, 80 lines or more 1; a type counts its members.",
            needs: "Calls, reads, writes, type links and imports in the graph, and the `mentions` of each name (graphs parsed again by this version have them). A name written anywhere else in the code, a test or a guessed link counts as a use.",
            fix: "Delete it; if it is meant for the outside, say so where it is declared and keep it out of the check.",
            ignore: "The public API of a library, entry points called by a framework or by name (handlers, plugins), and code used by what is not parsed (templates, configuration): they are not seen as uses.",
            applies_to: AppliesTo::Nodes,
            run: unused,
        },
        FnRule {
            code: "DEAD002",
            title: "Used only by unused code",
            summary: "Code whose every user is itself unused, so that nothing live reaches it. Loops of dead code that call one another are found here.",
            why: "It looks used, so nobody deletes it, yet no path from the live code leads to it.",
            weight: "As for unused code, a fifth less.",
            needs: "Calls, reads, writes and type links in the graph.",
            fix: "Delete it with the unused code that is its only user (listed).",
            ignore: "The same as for unused code: it is dead only when the code that uses it is.",
            applies_to: AppliesTo::Nodes,
            run: used_by_the_unused,
        },
    ];
    list.into_iter()
        .map(|rule| Box::new(rule) as Box<dyn Rule>)
        .collect()
}

fn weight(context: &Context<'_>, node: usize, reach: &Reach) -> (f64, usize, u32) {
    let members: Vec<usize> = context
        .members(node)
        .iter()
        .copied()
        .filter(|&member| reach.dead(member))
        .collect();
    let lines = if members.is_empty() {
        context.lines(node)
    } else {
        context
            .lines(node)
            .max(members.iter().map(|&member| context.lines(member)).sum())
    };
    (
        0.2 + 0.8 * ramp(f64::from(lines), 1.0, BIG),
        members.len(),
        lines,
    )
}

fn noun(kind: NodeKind) -> &'static str {
    match kind {
        NodeKind::Function => "function",
        NodeKind::Method => "method",
        NodeKind::Field => "field",
        NodeKind::Variable => "variable",
        NodeKind::Constant => "constant",
        NodeKind::Interface => "interface",
        NodeKind::Enum => "enum",
        _ => "type",
    }
}

fn unused(context: &Context<'_>, found: &mut Findings<'_>) {
    let reach = reach(context);
    for node in context
        .nodes()
        .filter(|&node| reach.dead(node) && !reach.inside_dead_type(node))
    {
        if !reach.users[node].is_empty() {
            continue;
        }
        let (weight, members, lines) = weight(context, node, &reach);
        let held = if members > 0 {
            format!(", with {}", counted(members, "member"))
        } else {
            String::new()
        };
        let message = format!(
            "{} `{}` ({}) is never used{held}: {}.",
            noun(context.kind(node)),
            context.short(node),
            context.place(node).unwrap_or_default(),
            counted(lines as usize, "line")
        );
        found.node(context, node, weight, message, Vec::new());
    }
}

fn used_by_the_unused(context: &Context<'_>, found: &mut Findings<'_>) {
    let reach = reach(context);
    for node in context
        .nodes()
        .filter(|&node| reach.dead(node) && !reach.inside_dead_type(node))
    {
        let mut users: BTreeMap<usize, ()> =
            reach.users[node].iter().map(|&user| (user, ())).collect();
        users.remove(&node);
        if users.is_empty() {
            continue;
        }
        let names: Vec<String> = users.keys().map(|&user| context.short(user)).collect();
        let (weight, _, lines) = weight(context, node, &reach);
        let message = format!(
            "{} `{}` ({}) is used only by unused code, {}: {}.",
            noun(context.kind(node)),
            context.short(node),
            context.place(node).unwrap_or_default(),
            counted(lines as usize, "line"),
            listed(&names, NAMES)
        );
        let involves = users
            .keys()
            .take(NAMES)
            .map(|&user| involved(&context.node(user).id, "unused user"))
            .collect();
        found.node(context, node, weight * 0.8, message, involves);
    }
}
