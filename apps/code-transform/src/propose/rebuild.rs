//! The graph of the proposal: the new types, with the data and transformations they own.

use super::*;

/// Writes the variant graph.
pub(super) fn build_graph(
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

pub(super) fn synthetic(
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
    pub(super) fn kind_of(&self, originals: &HashMap<&str, &Node>, data: usize) -> NodeKind {
        originals
            .get(self.data[data].as_str())
            .map_or(NodeKind::Field, |node| node.kind)
    }
}
