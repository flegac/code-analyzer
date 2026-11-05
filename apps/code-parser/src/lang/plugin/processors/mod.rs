//! Built-in processors: the part of a language that tree-sitter queries cannot say. A plugin names the processors it
//! needs in its manifest (`extraction.processors`); they run after its queries.

mod sql;

use tree_sitter::Node;

use crate::lang::common::Cx;

type Processor = fn(Node<'_>, &mut Cx<'_>);

/// The processors, by name.
const PROCESSORS: &[(&str, Processor)] = &[("sql", sql::walk)];

pub fn names() -> impl Iterator<Item = &'static str> {
    PROCESSORS.iter().map(|(name, _)| *name)
}

/// Runs the processor `name`; false when there is none of that name.
pub fn run(name: &str, root: Node<'_>, cx: &mut Cx<'_>) -> bool {
    match PROCESSORS.iter().find(|(known, _)| *known == name) {
        Some((_, processor)) => {
            processor(root, cx);
            true
        }
        None => false,
    }
}
