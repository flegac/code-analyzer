//! Turning the matches of a query into the ordered steps that make the facts.

use super::*;

/// A query match, reduced to what the capture names say.
pub(super) struct Hit<'t> {
    pub(super) pattern: usize,
    pub(super) caps: Vec<(Cap, Node<'t>)>,
}

impl<'t> Hit<'t> {
    pub(super) fn nodes(&self, wanted: fn(Cap) -> bool) -> impl Iterator<Item = Node<'t>> + '_ {
        self.caps
            .iter()
            .filter(move |(cap, _)| wanted(*cap))
            .map(|(_, node)| *node)
    }

    pub(super) fn first(&self, wanted: fn(Cap) -> bool) -> Option<Node<'t>> {
        self.nodes(wanted).next()
    }
}

pub(super) enum Action<'t> {
    Def {
        extent: Node<'t>,
        kind: Option<NodeKind>,
    },
    Import(Node<'t>),
    ImportTree(Node<'t>),
    Scope(Node<'t>),
    Inherit(Node<'t>, EdgeKind),
    Local(Node<'t>),
    LocalPattern(Node<'t>),
    Skip(Node<'t>),
    Bind(Node<'t>),
    TypeRef(Node<'t>),
    Ref(Node<'t>, AccessKind),
    Rest(Node<'t>),
}

impl Action<'_> {
    pub(super) fn rank(&self) -> u8 {
        match self {
            Self::Def { .. } | Self::Scope(_) => 0,
            Self::Import(_) | Self::ImportTree(_) => 1,
            Self::Inherit(..) => 2,
            Self::Local(_) | Self::LocalPattern(_) | Self::Skip(_) => 3,
            Self::Bind(..) => 3,
            Self::TypeRef(_) => 4,
            Self::Rest(_) => 6,
            Self::Ref(..) => 5,
        }
    }

    pub(super) fn node(&self) -> Node<'_> {
        match self {
            Self::Def { extent, .. } => *extent,
            Self::Import(node)
            | Self::ImportTree(node)
            | Self::Scope(node)
            | Self::Inherit(node, _)
            | Self::Local(node)
            | Self::LocalPattern(node)
            | Self::Skip(node)
            | Self::Bind(node)
            | Self::TypeRef(node)
            | Self::Rest(node)
            | Self::Ref(node, _) => *node,
        }
    }
}

pub(super) struct Step<'t> {
    pub(super) hit: usize,
    pub(super) action: Action<'t>,
}

/// Reads the facts of a syntax tree into `cx`.
pub fn extract(syntax: &Syntax, query: &Query, program: &Program, root: Node<'_>, cx: &mut Cx<'_>) {
    let source = cx.source();
    let mut cursor = QueryCursor::new();
    let mut hits = Vec::new();
    let mut matches = cursor.matches(query, root, source);
    while let Some(found) = matches.next() {
        hits.push(Hit {
            pattern: found.pattern_index,
            caps: found
                .captures
                .iter()
                .map(|capture| (program.caps[capture.index as usize], capture.node))
                .collect(),
        });
    }

    let mut steps = Vec::new();
    for (index, hit) in hits.iter().enumerate() {
        plan(index, hit, &mut steps);
    }
    steps.sort_by_key(|step| {
        let node = step.action.node();
        (
            node.start_byte(),
            Reverse(node.end_byte()),
            step.action.rank(),
            hits[step.hit].pattern,
            step.hit,
        )
    });

    let mut run = Run {
        syntax,
        program,
        cx,
        open: Vec::new(),
        pending: Vec::new(),
        consumed: HashSet::new(),
        imports: HashMap::new(),
    };
    for step in &steps {
        run.close_scopes_before(step.action.node().start_byte());
        run.open_scopes_at(step.action.node().start_byte());
        run.apply(&hits[step.hit], &step.action);
    }
    run.close_scopes_before(usize::MAX);
}

pub(super) fn plan<'t>(index: usize, hit: &Hit<'t>, steps: &mut Vec<Step<'t>>) {
    let mut push = |action| steps.push(Step { hit: index, action });
    for (cap, node) in &hit.caps {
        match *cap {
            Cap::Def(kind) => push(Action::Def {
                extent: *node,
                kind,
            }),
            Cap::Import => push(Action::Import(*node)),
            Cap::ImportTree => push(Action::ImportTree(*node)),
            Cap::Scope => push(Action::Scope(*node)),
            Cap::Inherit(edge) => push(Action::Inherit(*node, edge)),
            Cap::Local => push(Action::Local(*node)),
            Cap::LocalPattern => push(Action::LocalPattern(*node)),
            Cap::Skip => push(Action::Skip(*node)),
            Cap::Bind => push(Action::Bind(*node)),
            Cap::Ref(kind) => push(Action::Ref(*node, kind)),
            Cap::RefRest => push(Action::Rest(*node)),
            Cap::TypeRef
                if hit
                    .first(|cap| matches!(cap, Cap::Def(_) | Cap::Bind | Cap::Ref(_)))
                    .is_none() =>
            {
                push(Action::TypeRef(*node));
            }
            _ => {}
        }
    }
}
