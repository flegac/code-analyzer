//! The architecture: who depends on whom between files, and how big the parts are.

use super::cycles::import_cycles;
use super::direction::against_the_grain;
use super::inheritance::deep_inheritance;
use super::size::{holds_too_much, imports_a_lot, large_files};
use crate::audit::engine::{FnRule, Rule};
use crate::audit::report::AppliesTo;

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
