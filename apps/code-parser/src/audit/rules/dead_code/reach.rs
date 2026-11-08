//! What live code reaches: the part of the dead-code audit that follows the uses from the code that runs.

use std::collections::{HashMap, VecDeque};

use crate::audit::context::Context;
use crate::graph::EdgeKind::{Calls, Extends, Implements, Imports, Reads, TypeOf, Writes};
use crate::graph::{AttrValue, EdgeKind, NodeKind};

/// What makes a use. A name imported counts: the graph does not see a class passed as a value, a function given as a callback
/// or a token handed to a framework, and the import is what shows that the name is wanted.
const USES: [EdgeKind; 7] = [Calls, Reads, Writes, Extends, Implements, TypeOf, Imports];

/// Methods a framework calls by name.
const CALLED_BY_NAME: [&str; 10] = [
    "constructor",
    "ngOnInit",
    "ngOnChanges",
    "ngOnDestroy",
    "ngDoCheck",
    "ngAfterViewInit",
    "ngAfterContentInit",
    "setUp",
    "tearDown",
    "setup",
];

pub(super) struct Reach {
    judged: Vec<bool>,
    live: Vec<bool>,
    owner: Vec<Option<usize>>,
    /// Who uses each node, live or not.
    pub(super) users: Vec<Vec<usize>>,
}

impl Reach {
    pub(super) fn dead(&self, node: usize) -> bool {
        self.judged[node] && !self.live[node]
    }

    /// Dead and held by a dead type: the type is what is reported.
    pub(super) fn inside_dead_type(&self, node: usize) -> bool {
        self.owner[node].is_some_and(|owner| self.dead(owner))
    }
}

fn is_judged(context: &Context<'_>, node: usize) -> bool {
    context.audited(node)
        && (context.is_data(node) || context.is_operation(node) || context.kind(node).is_type())
}

/// Marks a node live, and the type that holds it: a member cannot run without its type.
fn mark(mut node: usize, reach: &mut [bool], queue: &mut VecDeque<usize>, owner: &[Option<usize>]) {
    while !reach[node] {
        reach[node] = true;
        queue.push_back(node);
        match owner[node] {
            Some(above) => node = above,
            None => return,
        }
    }
}

/// Entry points need no user: `main`, special methods, what a type declares for others to implement, and what implements or
/// overrides it (reached through the interface, which a call link does not show).
fn is_entry(
    context: &Context<'_>,
    node: usize,
    owner: Option<usize>,
    supers: &HashMap<usize, Vec<usize>>,
) -> bool {
    let name = context.node(node).name.as_str();
    if name == "main"
        || CALLED_BY_NAME.contains(&name)
        || (name.starts_with("__") && name.ends_with("__"))
    {
        return true;
    }
    let Some(owner) = owner else { return false };
    if context.kind(owner) == NodeKind::Interface {
        return true;
    }
    supers.get(&owner).is_some_and(|parents| {
        parents.iter().any(|&parent| {
            !context.audited(parent)
                || context
                    .members(parent)
                    .iter()
                    .any(|&member| context.node(member).name == name)
        })
    })
}

/// Whether the name of the node is written somewhere besides where it is declared. A graph without the count (made by an
/// older parser) says nothing, and the node is left alone.
fn mentioned(context: &Context<'_>, node: usize, declared: &HashMap<&str, u32>) -> bool {
    let data = context.node(node);
    let Some(AttrValue::Number(written)) = data.attrs.get("mentions") else {
        return true;
    };
    *written > declared.get(data.name.as_str()).copied().unwrap_or(1)
}

pub(super) fn reach(context: &Context<'_>) -> Reach {
    let graph = context.graph;
    let count = graph.nodes.len();
    let judged: Vec<bool> = (0..count).map(|node| is_judged(context, node)).collect();
    let owner: Vec<Option<usize>> = (0..count)
        .map(|node| {
            let parent = graph.nodes[node]
                .parent
                .as_deref()
                .and_then(|id| context.position(id))?;
            (judged[node] && judged[parent] && context.kind(parent).is_type()).then_some(parent)
        })
        .collect();
    let mut supers: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut users = vec![Vec::new(); count];
    let mut out = vec![Vec::new(); count];
    let mut live = vec![false; count];
    let mut queue = VecDeque::new();
    for edge in &graph.edges {
        let (Some(source), Some(target)) = (
            context.position(&edge.source),
            context.position(&edge.target),
        ) else {
            continue;
        };
        if matches!(edge.kind, Extends | Implements) {
            supers.entry(source).or_default().push(target);
        }
        if !USES.contains(&edge.kind) || source == target || !judged[target] {
            continue;
        }
        users[target].push(source);
        // what is not judged (a file, a test, a library) is code that runs: it keeps alive what it uses
        if judged[source] {
            out[source].push(target);
        } else {
            mark(target, &mut live, &mut queue, &owner);
        }
    }
    let mut declared: HashMap<&str, u32> = HashMap::new();
    for data in &graph.nodes {
        *declared.entry(data.name.as_str()).or_default() += 1;
    }
    for node in (0..count).filter(|&node| judged[node]) {
        if is_entry(context, node, owner[node], &supers) || mentioned(context, node, &declared) {
            mark(node, &mut live, &mut queue, &owner);
        }
    }
    while let Some(node) = queue.pop_front() {
        for &target in &out[node] {
            mark(target, &mut live, &mut queue, &owner);
        }
    }
    Reach {
        judged,
        live,
        owner,
        users,
    }
}
