//! Builds the proposed regrouping: new types made of the data used together, each owning the
//! transformations that use it most.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use code_parser::graph::{
    AttrValue, CodeGraph, Confidence, EdgeKind, Generator, GraphBuilder, Meta, Node, NodeKind,
    Origin,
};
use serde::Serialize;

use crate::metrics::{Metrics, evaluate, group_cohesion};
use crate::usage::{Usage, UsageOptions};

/// Id of the synthetic module holding the proposed types.
pub const MODULE: &str = "proposed";

#[derive(Debug, Clone)]
pub struct Options {
    pub usage: UsageOptions,
    /// Louvain resolution: above 1 gives more, smaller groups.
    pub resolution: f64,
    /// Data pairs whose usage similarity is lower are considered unrelated.
    pub min_similarity: f64,
    pub generated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GroupReport {
    pub name: String,
    pub cohesion: f64,
    /// Original ids of the data in the group.
    pub fields: Vec<String>,
    /// Original ids of the transformations that became its methods.
    pub methods: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Move {
    pub data: String,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Report {
    pub source: String,
    pub before: Metrics,
    pub after: Metrics,
    pub groups: Vec<GroupReport>,
    /// Data that ends up outside the type it is declared in.
    pub moved: Vec<Move>,
    /// Data nothing reads or writes.
    pub unused: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct Proposal {
    pub graph: CodeGraph,
    pub report: Report,
}

pub fn propose(graph: &CodeGraph, options: &Options) -> Proposal {
    let usage = Usage::from_graph(graph, options.usage);
    let similarity = usage.similarity_graph(options.min_similarity);

    let before = current_partition(&usage);
    let after = proposed_partition(&usage, &similarity.communities(options.resolution));
    let names = group_names(&usage, &before, &after);

    let report_metrics = (
        evaluate(&usage, &similarity, &before, options.resolution),
        evaluate(&usage, &similarity, &after, options.resolution),
    );

    let homes: Vec<Option<usize>> = (0..usage.transformations.len())
        .map(|t| home_of(&usage, &after, t))
        .collect();
    let output = build_graph(graph, &usage, &after, &names, &homes, options);

    let mut members: BTreeMap<usize, (Vec<String>, Vec<String>)> = BTreeMap::new();
    for (data, &group) in after.iter().enumerate() {
        members
            .entry(group)
            .or_default()
            .0
            .push(usage.data[data].clone());
    }
    for (transformation, home) in homes.iter().enumerate() {
        if let Some(group) = home {
            members
                .entry(*group)
                .or_default()
                .1
                .push(usage.transformations[transformation].clone());
        }
    }
    let group_reports = members
        .into_iter()
        .map(|(group, (fields, methods))| GroupReport {
            name: names[&group].clone(),
            cohesion: group_cohesion(&usage, &after, group),
            fields,
            methods,
        })
        .collect();

    let moved = (0..usage.data.len())
        .filter_map(|data| {
            let from = simple_name(&usage.current_group[data]).to_owned();
            let to = names[&after[data]].clone();
            (from != to).then(|| Move {
                data: usage.data[data].clone(),
                from,
                to,
            })
        })
        .collect();

    Proposal {
        graph: output,
        report: Report {
            source: graph.meta.name.clone(),
            before: report_metrics.0,
            after: report_metrics.1,
            groups: group_reports,
            moved,
            unused: usage
                .unused()
                .into_iter()
                .map(|data| usage.data[data].clone())
                .collect(),
        },
    }
}

/// Group of each data node today: the type (or module) declaring it.
fn current_partition(usage: &Usage) -> Vec<usize> {
    let mut indices: BTreeMap<&str, usize> = BTreeMap::new();
    usage
        .current_group
        .iter()
        .map(|group| {
            let next = indices.len();
            *indices.entry(group.as_str()).or_insert(next)
        })
        .collect()
}

/// Louvain communities, with every unused data node moved to one dedicated group.
fn proposed_partition(usage: &Usage, communities: &[usize]) -> Vec<usize> {
    let unused: HashSet<usize> = usage.unused().into_iter().collect();
    let dead_group = communities.iter().max().map_or(0, |max| max + 1);
    let mut partition: Vec<usize> = (0..communities.len())
        .map(|data| {
            if unused.contains(&data) {
                dead_group
            } else {
                communities[data]
            }
        })
        .collect();

    let mut seen: Vec<usize> = Vec::new();
    for group in &mut partition {
        let index = seen.iter().position(|s| s == group).unwrap_or_else(|| {
            seen.push(*group);
            seen.len() - 1
        });
        *group = index;
    }
    partition
}

/// The group a transformation uses most; `None` when it uses no data.
fn home_of(usage: &Usage, partition: &[usize], transformation: usize) -> Option<usize> {
    let mut weights: BTreeMap<usize, f64> = BTreeMap::new();
    for &(data, weight) in &usage.uses[transformation] {
        *weights.entry(partition[data]).or_default() += weight;
    }
    weights
        .into_iter()
        .fold(
            None,
            |best: Option<(usize, f64)>, (group, weight)| match best {
                Some((_, best_weight)) if best_weight >= weight => best,
                _ => Some((group, weight)),
            },
        )
        .map(|(group, _)| group)
}

pub(crate) fn simple_name(id: &str) -> &str {
    id.rsplit(['/', ':', '.']).next().unwrap_or(id)
}

/// Words of an identifier: `snake_case`, `camelCase` and `PascalCase` alike, lowercased.
pub(crate) fn tokens(name: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    let mut previous_lower = false;
    for character in name.chars() {
        if !character.is_alphanumeric() {
            if !current.is_empty() {
                words.push(std::mem::take(&mut current));
            }
            previous_lower = false;
            continue;
        }
        if character.is_uppercase() && previous_lower && !current.is_empty() {
            words.push(std::mem::take(&mut current));
        }
        previous_lower = character.is_lowercase() || character.is_numeric();
        current.extend(character.to_lowercase());
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

fn pascal(words: &[String]) -> String {
    words
        .iter()
        .map(|word| {
            let mut chars = word.chars();
            chars
                .next()
                .map(|first| first.to_uppercase().chain(chars).collect::<String>())
                .unwrap_or_default()
        })
        .collect()
}

/// A name per group: the declaring type when it dominates the group, completed with the most
/// common words of the data names when that type is split, or just those words.
fn group_names(usage: &Usage, before: &[usize], after: &[usize]) -> BTreeMap<usize, String> {
    let mut members: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (data, &group) in after.iter().enumerate() {
        members.entry(group).or_default().push(data);
    }
    let mut size_before: HashMap<usize, usize> = HashMap::new();
    let mut spread: HashMap<usize, BTreeSet<usize>> = HashMap::new();
    for (data, &old) in before.iter().enumerate() {
        *size_before.entry(old).or_default() += 1;
        spread.entry(old).or_default().insert(after[data]);
    }
    let unused: HashSet<usize> = usage.unused().into_iter().collect();

    let mut taken: HashSet<String> = HashSet::new();
    let mut names = BTreeMap::new();
    for (group, data) in &members {
        let base = if data.iter().all(|d| unused.contains(d)) {
            "Unused".to_owned()
        } else {
            base_name(usage, before, data, &spread)
        };
        let mut name = base.clone();
        let mut suffix = 2;
        while !taken.insert(name.clone()) {
            name = format!("{base}{suffix}");
            suffix += 1;
        }
        names.insert(*group, name);
    }
    names
}

fn base_name(
    usage: &Usage,
    before: &[usize],
    data: &[usize],
    spread: &HashMap<usize, BTreeSet<usize>>,
) -> String {
    let mut frequency: BTreeMap<String, usize> = BTreeMap::new();
    for &d in data {
        for word in tokens(simple_name(&usage.data[d])) {
            *frequency.entry(word).or_default() += 1;
        }
    }
    let mut words: Vec<(String, usize)> = frequency.into_iter().collect();
    words.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then_with(|| b.0.len().cmp(&a.0.len()))
            .then_with(|| a.0.cmp(&b.0))
    });
    let top: Vec<String> = words.into_iter().take(2).map(|(word, _)| word).collect();

    let mut origin: BTreeMap<usize, usize> = BTreeMap::new();
    for &d in data {
        *origin.entry(before[d]).or_default() += 1;
    }
    let dominant = origin
        .into_iter()
        .max_by_key(|&(old, count)| (count, std::cmp::Reverse(old)));
    let Some((old, count)) = dominant.filter(|&(_, count)| count * 5 >= data.len() * 3) else {
        return if top.is_empty() {
            "Group".to_owned()
        } else {
            format!("{}Data", pascal(&top))
        };
    };

    let owner = data
        .iter()
        .find(|&&d| before[d] == old)
        .map(|&d| pascal(&tokens(simple_name(&usage.current_group[d]))));
    let owner = owner
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "Group".to_owned());
    let whole = spread.get(&old).is_some_and(|groups| groups.len() == 1) && count == data.len();
    if whole {
        owner
    } else {
        format!("{owner}{}", pascal(&top))
    }
}

/// Writes the variant graph.
fn build_graph(
    source: &CodeGraph,
    usage: &Usage,
    partition: &[usize],
    names: &BTreeMap<usize, String>,
    homes: &[Option<usize>],
    options: &Options,
) -> CodeGraph {
    let originals: HashMap<&str, &Node> = source
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect();
    let mut builder = GraphBuilder::default();
    let mut new_id: HashMap<&str, String> = HashMap::new();
    let mut used_ids: HashSet<String> = HashSet::new();

    builder.add_node(synthetic(
        MODULE.to_owned(),
        NodeKind::Module,
        MODULE,
        None,
        BTreeMap::new(),
    ));
    for (group, name) in names {
        let id = format!("{MODULE}::{name}");
        let mut attrs = BTreeMap::new();
        attrs.insert("proposed".to_owned(), AttrValue::Bool(true));
        attrs.insert(
            "cohesion".to_owned(),
            AttrValue::Number((group_cohesion(usage, partition, *group) * 100.0).round() as u32),
        );
        builder.add_node(synthetic(
            id.clone(),
            NodeKind::Class,
            name,
            Some(MODULE.to_owned()),
            attrs,
        ));
        builder.add_edge(MODULE, &id, EdgeKind::Contains, Confidence::Exact);
        used_ids.insert(id);
    }

    let mut place = |builder: &mut GraphBuilder,
                     original: &'_ str,
                     kind: NodeKind,
                     parent_id: &str,
                     parent_prefix: String| {
        let node = originals[original];
        let mut id = format!("{parent_prefix}/{}", node.name);
        let mut suffix = 2;
        while !used_ids.insert(id.clone()) {
            id = format!("{parent_prefix}/{}{suffix}", node.name);
            suffix += 1;
        }
        let mut attrs = node.attrs.clone();
        attrs.insert("from".to_owned(), AttrValue::Text(original.to_owned()));
        builder.add_node(Node {
            id: id.clone(),
            kind,
            name: node.name.clone(),
            parent: Some(parent_id.to_owned()),
            origin: Origin::Internal,
            loc: node.loc.clone(),
            attrs,
        });
        builder.add_edge(parent_id, &id, EdgeKind::Contains, Confidence::Exact);
        id
    };

    for (data, &group) in partition.iter().enumerate() {
        let type_id = format!("{MODULE}::{}", names[&group]);
        let id = place(
            &mut builder,
            &usage.data[data],
            usage.kind_of(&originals, data),
            &type_id,
            type_id.clone(),
        );
        new_id.insert(&usage.data[data], id);
    }

    let called: HashSet<&str> = source
        .edges
        .iter()
        .filter(|edge| edge.kind == EdgeKind::Calls)
        .flat_map(|edge| [edge.source.as_str(), edge.target.as_str()])
        .collect();
    for (transformation, home) in homes.iter().enumerate() {
        let original = usage.transformations[transformation].as_str();
        match home {
            Some(group) => {
                let type_id = format!("{MODULE}::{}", names[group]);
                let id = place(
                    &mut builder,
                    original,
                    NodeKind::Method,
                    &type_id,
                    type_id.clone(),
                );
                new_id.insert(original, id);
            }
            None if called.contains(original) => {
                let id = place(
                    &mut builder,
                    original,
                    NodeKind::Function,
                    MODULE,
                    MODULE.to_owned(),
                );
                new_id.insert(original, id);
            }
            None => {}
        }
    }

    for edge in &source.edges {
        if !matches!(
            edge.kind,
            EdgeKind::Reads | EdgeKind::Writes | EdgeKind::Calls
        ) {
            continue;
        }
        let (Some(from), Some(to)) = (
            new_id.get(edge.source.as_str()),
            new_id.get(edge.target.as_str()),
        ) else {
            continue;
        };
        for _ in 0..edge.count {
            builder.add_edge(from, to, edge.kind, edge.confidence);
        }
    }

    let meta = Meta {
        name: format!("{}-dop", source.meta.name),
        languages: source.meta.languages.clone(),
        root: source.meta.root.clone(),
        generator: Generator {
            name: env!("CARGO_PKG_NAME").to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
        },
        generated_at: options.generated_at.clone(),
        revision: source.meta.revision.clone(),
        format: source.meta.format,
    };
    let mut graph = builder.finish(meta);
    graph.views.sort_by_key(|view| view.name != "data-flow");
    graph
}

fn synthetic(
    id: String,
    kind: NodeKind,
    name: &str,
    parent: Option<String>,
    attrs: BTreeMap<String, AttrValue>,
) -> Node {
    Node {
        id,
        kind,
        name: name.to_owned(),
        parent,
        origin: Origin::Internal,
        loc: None,
        attrs,
    }
}

impl Usage {
    /// Kind of the original data node (field or variable).
    fn kind_of(&self, originals: &HashMap<&str, &Node>, data: usize) -> NodeKind {
        originals
            .get(self.data[data].as_str())
            .map_or(NodeKind::Field, |node| node.kind)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::usage::fixtures;

    fn options() -> Options {
        Options {
            usage: UsageOptions::default(),
            resolution: 1.0,
            min_similarity: 0.1,
            generated_at: String::new(),
        }
    }

    #[test]
    fn splits_a_type_holding_two_unrelated_clusters() {
        let proposal = propose(&fixtures::graph(), &options());
        let group_of = |field: &str| {
            proposal
                .report
                .groups
                .iter()
                .find(|g| g.fields.iter().any(|f| f == field))
                .map(|g| g.name.clone())
                .unwrap()
        };

        assert_eq!(group_of("m::Shape/x"), group_of("m::Shape/y"));
        assert_eq!(group_of("m::Shape/color"), group_of("m::Shape/width"));
        assert_ne!(group_of("m::Shape/x"), group_of("m::Shape/color"));
        assert_eq!(group_of("m::Shape/unused"), "Unused");
        assert!(proposal.report.after.cohesion > proposal.report.before.cohesion);
        assert!(proposal.report.after.modularity > proposal.report.before.modularity);
        assert_eq!(proposal.report.unused, ["m::Shape/unused"]);
    }

    #[test]
    fn transformations_follow_their_data() {
        let proposal = propose(&fixtures::graph(), &options());
        let graph = &proposal.graph;
        let id_from = |original: &str| {
            graph
                .nodes
                .iter()
                .find(|n| n.attrs.get("from") == Some(&AttrValue::Text(original.to_owned())))
                .unwrap()
                .clone()
        };

        let move_to = id_from("m::Shape/move_to");
        let x = id_from("m::Shape/x");
        assert_eq!(move_to.parent, x.parent);
        assert!(
            graph
                .edges
                .iter()
                .any(|e| e.source == move_to.id && e.target == x.id && e.kind == EdgeKind::Writes)
        );
        assert_eq!(graph.meta.name, "shapes-dop");
        assert_eq!(graph.views[0].name, "data-flow");
    }

    #[test]
    fn keeps_calls_between_proposed_nodes() {
        let proposal = propose(&fixtures::graph(), &options());
        let graph = &proposal.graph;

        let main = graph
            .nodes
            .iter()
            .find(|n| n.attrs.get("from") == Some(&AttrValue::Text("m::main".into())))
            .unwrap();
        assert_eq!(main.kind, NodeKind::Function);
        assert_eq!(
            graph
                .edges
                .iter()
                .filter(|e| e.source == main.id && e.kind == EdgeKind::Calls)
                .count(),
            2
        );
    }

    #[test]
    fn names_identifiers_by_words() {
        assert_eq!(tokens("fooBar_baz2"), ["foo", "bar", "baz2"]);
        assert_eq!(pascal(&tokens("grid_size")), "GridSize");
        assert_eq!(simple_name("pkg.mod::Cls/field"), "field");
    }
}
