//! Data belongs to the type that holds it: what is written from outside has no owner.

use std::collections::BTreeMap;

use super::{counted, involved, listed, ramp};
use crate::audit::context::Context;
use crate::audit::engine::{Findings, FnRule, Rule};
use crate::audit::report::AppliesTo;
use crate::graph::EdgeKind::Writes;

/// Names of fields and operations given in a sentence.
const NAMES: usize = 6;

pub fn rules() -> Vec<Box<dyn Rule>> {
    let list = vec![FnRule {
        code: "DOP001",
        title: "Data written from outside its type",
        summary: "Operations of another type and another file write the fields (or variables) a type holds.",
        why: "A type that does not own the writes to its data cannot keep it consistent: any writer can break what the others expect, and the data has no home.",
        weight: "One writing operation 0.3, six or more 1.",
        needs: "Writes in the graph.",
        fix: "Give the type that holds the data a method that does the writing, and call it instead; or move the operation into that type.",
        ignore: "Constructors and builders that fill a type right after creating it.",
        applies_to: AppliesTo::Nodes,
        run: written_from_outside,
    }];
    list.into_iter()
        .map(|rule| Box::new(rule) as Box<dyn Rule>)
        .collect()
}

/// Who writes what, for one type whose data is written from outside.
#[derive(Default)]
struct Outsiders {
    /// Writer, and the data it writes.
    writers: BTreeMap<usize, Vec<usize>>,
    fields: Vec<usize>,
}

fn written_from_outside(context: &Context<'_>, found: &mut Findings<'_>) {
    let mut by_home: BTreeMap<usize, Outsiders> = BTreeMap::new();
    for edge in context.uses().filter(|edge| edge.kind == Writes) {
        let (Some(writer), Some(data)) = (
            context.position(&edge.source),
            context.position(&edge.target),
        ) else {
            continue;
        };
        if !context.is_operation(writer) || !context.is_data(data) {
            continue;
        }
        if context.home(writer) == context.home(data)
            || context.file_of(writer) == context.file_of(data)
        {
            continue;
        }
        let entry = by_home.entry(context.home(data)).or_default();
        entry.writers.entry(writer).or_default().push(data);
        if !entry.fields.contains(&data) {
            entry.fields.push(data);
        }
    }
    for (home, outsiders) in by_home {
        let writers = outsiders.writers.len();
        let fields: Vec<String> = outsiders
            .fields
            .iter()
            .map(|&field| context.node(field).name.clone())
            .collect();
        let message = format!(
            "{} {} {} of `{}` ({}) from outside: {}.",
            counted(writers, "operation"),
            if writers == 1 { "writes" } else { "write" },
            counted(fields.len(), "field"),
            context.short(home),
            context.place(home).unwrap_or_default(),
            listed(&fields, NAMES)
        );
        let mut involves: Vec<_> = outsiders
            .writers
            .iter()
            .take(NAMES)
            .map(|(&writer, data)| {
                let names: Vec<String> = data
                    .iter()
                    .map(|&field| context.node(field).name.clone())
                    .collect();
                involved(
                    &context.node(writer).id,
                    format!("writes {}", names.join(", ")),
                )
            })
            .collect();
        involves.extend(
            outsiders
                .fields
                .iter()
                .take(NAMES)
                .map(|&field| involved(&context.node(field).id, "written from outside")),
        );
        found.node(
            context,
            home,
            0.3 + 0.7 * ramp(writers as f64, 1.0, 6.0),
            message,
            involves,
        );
    }
}
