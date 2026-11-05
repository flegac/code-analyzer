//! The generic extractor: runs the tree-sitter queries of a plugin over a syntax tree and turns their captures
//! into the facts of the file.
//!
//! Captures (a capture is `@name` in a query pattern; `#set! key "value"` gives a pattern its properties):
//!
//! * `@def.<kind>` the extent of a definition, with `@name` its name. `kind` is a node kind (`class`, `interface`,
//!   `enum`, `field`, `variable`, `constant`, `function`, `method`, `symbol`) or `callable`: a method inside a type,
//!   a function elsewhere. Definitions nest by the position of their extents. `attr.<key>` properties become
//!   attributes of the node; `scope` (`type`, `function`, `none`) overrides the kind of scope it opens.
//!   A `@typeref` in the same pattern is the declared type of the definition.
//! * `@ref.read`, `@ref.write`, `@ref.call` a use of a name. Alone, the captured expression is read as a dotted
//!   name through the plugin's `names` syntax. With `@recv` (an expression) and `@name` (an identifier) the name is
//!   the receiver followed by the identifier. With `@name` only, the identifier is the name. Properties:
//!   `declares_field` makes `self.x = ..` define the field `x` of the enclosing type; `prefix` puts a name in front
//!   of the chain (`this` for `Foo() : x(1)`).
//! * `@ref.rest` a read that applies only to a node no other capture explained (every identifier, say).
//! * `@local` a name bound inside the enclosing function, found through the plugin's `declarators`.
//! * `@local.pattern` a destructuring pattern: every name it binds is a local (`patterns` syntax).
//! * `@bind` a name assigned: a local in a function, a field in a type, a variable (or a constant, when its name
//!   matches the plugin's `constantName`) at module level. A `@typeref` in the pattern is its declared type.
//! * `@skip` a node that is no use of a name (the name of a keyword argument).
//! * `@scope` the extent of a block whose members belong to the type named by `@name`, without defining it:
//!   `impl Type { .. }`.
//! * `@inherit.extends`, `@inherit.implements` a type the enclosing type derives from.
//! * `@typeref` a type annotation, owned by the definition of the pattern or, alone, by the enclosing scope.
//! * `@import` the extent of an import statement, with `@import.module`, `@import.name`, `@import.alias`,
//!   `@import.wildcard`. Properties: `import.separator` (joins the segments of the module, default `.`),
//!   `import.name_from_module` (the last segment of the module is the imported name), `import.member_of_module`
//!   (the last segment of the module is a member imported from the rest). `@import.default` is the local name of the
//!   default export. Matches of one statement make one import, unless `import.group` tells them apart.
//!   `@import.tree` is a nested import (`use a::{b, c as d}`), flattened with the plugin's `imports` syntax.
//!
//! Properties of a definition (`#set! key "value"`):
//!
//! * `attr.<key>` an attribute of the node; `scope` (`type`, `function`, `none`) the kind of scope it opens;
//!   `scope.at "start"` opens it from the start of the extent instead of after the name;
//! * `parent "type"` defines it in the enclosing type; `when` (`module`, `type`, `function`, `outside-module`) limits
//!   the pattern to a kind of scope;
//! * `qualified` (`last`, `owner`): the name is a qualified name; the node is named by its last segment, and with
//!   `owner` it belongs to the type named by the segment before (`Circle::area`);
//! * `data_only` skips declarators of functions (`int f(int)`).
//!
//! A pattern that captures every `identifier` as `@ref.read` reports the names the other patterns do not claim.

use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet};

use streaming_iterator::StreamingIterator;
use tree_sitter::{Node, Query, QueryCursor};

use super::manifest::{DeclaratorSyntax, FieldRule, ImportTree, MemberRule};
use crate::facts::{AccessKind, Import, ImportedName, Inherit, Pos, TypeRef};
use crate::graph::{AttrValue, EdgeKind, NodeKind};
use crate::lang::common::{Cx, ScopeKind, pos_of};

/// Node kinds, `parent>child` pairs of kinds, or `parent.field` pairs of a kind and a field, whose content is ignored.
#[derive(Debug, Default)]
pub struct Ignored {
    kinds: HashSet<String>,
    pairs: HashSet<(String, String)>,
    fields: Vec<(String, String)>,
}

impl Ignored {
    pub fn new(entries: &[String]) -> Self {
        let mut ignored = Self::default();
        for entry in entries {
            if let Some((parent, child)) = entry.split_once('>') {
                ignored.pairs.insert((parent.to_owned(), child.to_owned()));
            } else if let Some((parent, field)) = entry.split_once('.') {
                ignored.fields.push((parent.to_owned(), field.to_owned()));
            } else {
                ignored.kinds.insert(entry.clone());
            }
        }
        ignored
    }
}

/// The manifest's syntax tables, as lookups.
#[derive(Debug, Default)]
pub struct Syntax {
    pub leaf: HashSet<String>,
    pub member: Vec<MemberRule>,
    pub path: HashSet<String>,
    /// The field of a qualified name holding its last segment, where the name is located (default: the whole name).
    pub path_name: Option<String>,
    pub created: Vec<FieldRule>,
    pub unwrap: Vec<FieldRule>,
    pub type_leaf: HashSet<String>,
    pub type_path: HashSet<String>,
    pub type_wrapper: HashSet<String>,
    pub ignore: Ignored,
    pub ignore_references: Ignored,
    pub pattern_leaf: HashSet<String>,
    pub pattern_defaulted: Vec<FieldRule>,
    pub pattern_skip: HashSet<String>,
    /// Characters removed from the start of names (`#` of private members).
    pub trim_names: String,
    pub imports: ImportTree,
    pub declarators: DeclaratorSyntax,
    /// Names of module-level variables that are constants.
    pub constant_name: Option<regex::Regex>,
}

#[derive(Debug, Clone, Copy)]
enum Cap {
    Def(Option<NodeKind>),
    Name,
    Ref(AccessKind),
    /// A read that applies only when no other capture explains the node.
    RefRest,
    Recv,
    Local,
    /// A destructuring pattern: every name it binds is a local.
    LocalPattern,
    Skip,
    /// A name bound by an assignment.
    Bind,
    Inherit(EdgeKind),
    TypeRef,
    Import,
    ImportModule,
    ImportName,
    ImportAlias,
    ImportWildcard,
    ImportDefault,
    ImportTree,
    /// A scope opened for the extent, named by the last segment of `@name`: `impl Type { .. }`.
    Scope,
    Other,
}

/// What the capture names and properties of a compiled query mean.
pub struct Program {
    caps: Vec<Cap>,
    props: Vec<HashMap<String, String>>,
}

impl Program {
    pub fn new(query: &Query) -> Result<Self, String> {
        let mut caps = Vec::new();
        for name in query.capture_names() {
            caps.push(match *name {
                "name" => Cap::Name,
                "recv" => Cap::Recv,
                "local" => Cap::Local,
                "local.pattern" => Cap::LocalPattern,
                "skip" => Cap::Skip,
                "bind" => Cap::Bind,
                "typeref" => Cap::TypeRef,
                "import" => Cap::Import,
                "import.module" => Cap::ImportModule,
                "import.name" => Cap::ImportName,
                "import.alias" => Cap::ImportAlias,
                "import.wildcard" => Cap::ImportWildcard,
                "import.default" => Cap::ImportDefault,
                "import.tree" => Cap::ImportTree,
                "scope" => Cap::Scope,
                "ref.read" => Cap::Ref(AccessKind::Read),
                "ref.write" => Cap::Ref(AccessKind::Write),
                "ref.call" => Cap::Ref(AccessKind::Call),
                "ref.rest" => Cap::RefRest,
                "inherit.extends" => Cap::Inherit(EdgeKind::Extends),
                "inherit.implements" => Cap::Inherit(EdgeKind::Implements),
                other => match other.strip_prefix("def.") {
                    Some(kind) => Cap::Def(def_kind(kind)?),
                    // captures starting with `_` are for predicates only
                    None if other.starts_with('_') => Cap::Other,
                    None => return Err(format!("unknown capture @{other}")),
                },
            });
        }
        let props = (0..query.pattern_count())
            .map(|pattern| {
                query
                    .property_settings(pattern)
                    .iter()
                    .map(|property| {
                        (
                            property.key.to_string(),
                            property.value.as_deref().unwrap_or("true").to_owned(),
                        )
                    })
                    .collect()
            })
            .collect();
        Ok(Self { caps, props })
    }
}

/// `None` stands for `callable`.
fn def_kind(name: &str) -> Result<Option<NodeKind>, String> {
    Ok(Some(match name {
        "class" => NodeKind::Class,
        "interface" => NodeKind::Interface,
        "enum" => NodeKind::Enum,
        "field" => NodeKind::Field,
        "variable" => NodeKind::Variable,
        "constant" => NodeKind::Constant,
        "function" => NodeKind::Function,
        "method" => NodeKind::Method,
        "symbol" => NodeKind::Symbol,
        "callable" => return Ok(None),
        other => return Err(format!("unknown definition kind def.{other}")),
    }))
}

/// A query match, reduced to what the capture names say.
struct Hit<'t> {
    pattern: usize,
    caps: Vec<(Cap, Node<'t>)>,
}

impl<'t> Hit<'t> {
    fn nodes(&self, wanted: fn(Cap) -> bool) -> impl Iterator<Item = Node<'t>> + '_ {
        self.caps
            .iter()
            .filter(move |(cap, _)| wanted(*cap))
            .map(|(_, node)| *node)
    }

    fn first(&self, wanted: fn(Cap) -> bool) -> Option<Node<'t>> {
        self.nodes(wanted).next()
    }
}

enum Action<'t> {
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
    fn rank(&self) -> u8 {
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

    fn node(&self) -> Node<'_> {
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

struct Step<'t> {
    hit: usize,
    action: Action<'t>,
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

fn plan<'t>(index: usize, hit: &Hit<'t>, steps: &mut Vec<Step<'t>>) {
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

struct Run<'a, 'c, 's> {
    syntax: &'a Syntax,
    program: &'a Program,
    cx: &'c mut Cx<'s>,
    /// End offsets of the scopes opened here.
    open: Vec<usize>,
    /// Scopes of definitions already made, that open once their name is behind: (offset, path, kind, end).
    pending: Vec<(usize, String, ScopeKind, usize)>,
    /// Ranges of the names already explained by another capture (a declared name, a chain).
    consumed: HashSet<(usize, usize)>,
    /// The import of each statement and module, so that several matches of one statement make one import.
    imports: HashMap<(usize, usize, String), usize>,
}

impl Run<'_, '_, '_> {
    /// Opens the scopes of the definitions whose name lies before `offset`.
    fn open_scopes_at(&mut self, offset: usize) {
        let pending = std::mem::take(&mut self.pending);
        for (activation, path, scope, end) in pending {
            if activation > offset {
                self.pending.push((activation, path, scope, end));
            } else if end > offset {
                self.cx.enter(path, scope);
                self.open.push(end);
            }
        }
    }

    fn close_scopes_before(&mut self, offset: usize) {
        while self.open.last().is_some_and(|end| *end <= offset) {
            self.open.pop();
            self.cx.leave();
        }
    }

    fn property<'p>(&'p self, hit: &Hit<'_>, key: &str) -> Option<&'p str> {
        self.program.props[hit.pattern].get(key).map(String::as_str)
    }

    fn apply(&mut self, hit: &Hit<'_>, action: &Action<'_>) {
        let anchor = match action {
            Action::Def { extent, .. } => *extent,
            other => other.node(),
        };
        let scope = self.cx.scope_kind();
        let in_scope = match self.property(hit, "when") {
            Some("module") => scope == ScopeKind::Module,
            Some("outside-module") => scope != ScopeKind::Module,
            Some("type") => scope == ScopeKind::Type,
            Some("function") => scope == ScopeKind::Function,
            _ => true,
        };
        if !in_scope {
            return;
        }
        if self.is_ignored(anchor, &self.syntax.ignore)
            || (matches!(action, Action::Ref(..) | Action::Rest(_))
                && self.is_ignored(anchor, &self.syntax.ignore_references))
        {
            return;
        }
        match action {
            Action::Def { extent, kind } => self.define(hit, *extent, *kind),
            Action::Import(node) => self.import(hit, *node),
            Action::ImportTree(node) => {
                let mut imports = Vec::new();
                self.flatten_imports(*node, &mut Vec::new(), &mut imports);
                for import in imports {
                    self.cx.import(import);
                }
            }
            Action::Scope(extent) => self.open_named_scope(hit, *extent),
            Action::Inherit(node, edge) => {
                let mut claimed = Vec::new();
                let (Some(owner), Some((target, _))) =
                    (self.cx.enclosing_type(), self.chain_of(*node, &mut claimed))
                else {
                    return;
                };
                self.cx.facts.inherits.push(Inherit {
                    owner,
                    target,
                    kind: *edge,
                });
            }
            Action::Local(node) => {
                let Some((declared, _)) = self.declared_name(*node) else {
                    return;
                };
                self.consume(declared);
                let name = self.cx.text(declared).to_owned();
                self.cx.bind_local(&name);
            }
            Action::LocalPattern(node) => self.bind_pattern(*node),
            Action::Skip(node) => self.consume(*node),
            Action::Bind(node) => self.bind(hit, *node),
            Action::TypeRef(node) => {
                let owner = self.cx.scope_path().to_owned();
                self.type_ref(hit, *node, &owner);
            }
            Action::Ref(node, access) => self.reference(hit, *node, *access),
            Action::Rest(node) => {
                if !self
                    .consumed
                    .contains(&(node.start_byte(), node.end_byte()))
                    && !self.is_property(*node)
                    && !self.is_part_of_path(*node)
                {
                    self.reference(hit, *node, AccessKind::Read);
                }
            }
        }
    }

    /// The text of a name, without the prefix the plugin trims.
    fn name_text(&self, node: Node<'_>) -> String {
        self.cx
            .text(node)
            .trim_start_matches(|c| self.syntax.trim_names.contains(c))
            .to_owned()
    }

    fn consume(&mut self, node: Node<'_>) {
        self.consumed.insert((node.start_byte(), node.end_byte()));
    }

    fn type_ref(&mut self, hit: &Hit<'_>, node: Node<'_>, owner: &str) {
        let _ = hit;
        self.deep_type_refs(node, owner);
    }

    /// Every name used in a type annotation: `Dict[str, Foo]` refers to `Dict`, `str` and `Foo`.
    fn deep_type_refs(&mut self, node: Node<'_>, owner: &str) {
        let mut claimed = Vec::new();
        if let Some((target, _)) = self.chain_of(node, &mut claimed) {
            self.cx.facts.type_refs.push(TypeRef {
                owner: owner.to_owned(),
                target,
            });
            return;
        }
        for index in 0..node.named_child_count() {
            if let Some(child) = node.named_child(index) {
                self.deep_type_refs(child, owner);
            }
        }
    }

    /// The node of the name a declaration introduces, and whether a function declarator was crossed to reach it.
    /// Without declarator tables in the plugin, the node itself.
    fn declared_name<'t>(&self, node: Node<'t>) -> Option<(Node<'t>, bool)> {
        let tables = &self.syntax.declarators;
        if tables.leaf.is_empty() {
            return Some((node, false));
        }
        let (mut node, mut through_function) = (node, false);
        loop {
            let kind = node.kind();
            if tables.leaf.iter().any(|leaf| leaf == kind) {
                return Some((node, through_function));
            }
            if tables.callable.iter().any(|callable| callable == kind) {
                through_function = true;
            } else if !tables.wrapper.iter().any(|wrapper| wrapper == kind) {
                return None;
            }
            node = node
                .child_by_field_name("declarator")
                .or_else(|| node.named_child(0))?;
        }
    }

    /// A name that is a type: capitalised, or the name of a type defined so far.
    fn is_type_name(&self, name: &str) -> bool {
        name.chars().next().is_some_and(char::is_uppercase)
            || self
                .cx
                .facts
                .defs
                .iter()
                .any(|def| def.kind.is_type() && def.name == name)
    }

    fn define(&mut self, hit: &Hit<'_>, extent: Node<'_>, kind: Option<NodeKind>) {
        let Some(name_node) = hit.first(|cap| matches!(cap, Cap::Name)) else {
            return;
        };
        // a qualified name is no declarator: it is read by its segments
        let declared = if self.property(hit, "qualified").is_some() {
            Some((name_node, false))
        } else {
            self.declared_name(name_node)
        };
        let Some((name_node, through_function)) = declared else {
            return;
        };
        if through_function && self.property(hit, "data_only").is_some() {
            return;
        }
        self.consume(name_node);
        let kind = kind.unwrap_or(if self.cx.in_type() {
            NodeKind::Method
        } else {
            NodeKind::Function
        });
        let mut attrs = BTreeMap::new();
        for (key, value) in &self.program.props[hit.pattern] {
            if let Some(attr) = key.strip_prefix("attr.") {
                attrs.insert(attr.to_owned(), attribute(value));
            }
        }
        // `qualified`: the name is the last segment of a qualified name; with `owner`, the segment before it names
        // the type the definition belongs to (`Circle::area`)
        let (name, owner_type) = match self.property(hit, "qualified") {
            Some(mode) => {
                let Some(mut path) = self.segments(name_node) else {
                    return;
                };
                let Some(name) = path.pop() else {
                    return;
                };
                let owner = (mode == "owner")
                    .then(|| {
                        path.last()
                            .filter(|segment| self.is_type_name(segment))
                            .cloned()
                    })
                    .flatten();
                (name, owner)
            }
            None => (self.name_text(name_node), None),
        };
        let known = self.cx.facts.defs.len();
        let (kind, path) = match (owner_type, self.property(hit, "parent")) {
            (Some(owner), _) => (
                NodeKind::Method,
                self.cx
                    .define_in(&owner, NodeKind::Method, &name, extent, name_node, attrs),
            ),
            (None, Some("type")) => {
                let Some(owner) = self.cx.enclosing_type() else {
                    return;
                };
                (
                    kind,
                    self.cx
                        .define_in(&owner, kind, &name, extent, name_node, attrs),
                )
            }
            _ => (kind, self.cx.define(kind, &name, extent, name_node, attrs)),
        };
        // a name defined twice keeps its first definition, and so its type
        if self.cx.facts.defs.len() > known {
            for declared in hit.nodes(|cap| matches!(cap, Cap::TypeRef)) {
                self.type_ref(hit, declared, &path);
            }
        }
        let scope = match self.property(hit, "scope") {
            Some("type") => Some(ScopeKind::Type),
            Some("function") => Some(ScopeKind::Function),
            Some(_) => None,
            None if kind.is_type() => Some(ScopeKind::Type),
            None if kind.is_transformation() => Some(ScopeKind::Function),
            None => None,
        };
        if let Some(scope) = scope {
            // the members of a definition whose name follows its body (`typedef struct { .. } Name;`) need the scope
            // from the start
            let activation = match self.property(hit, "scope.at") {
                Some("start") => extent.start_byte(),
                _ => name_node.end_byte(),
            };
            self.pending
                .push((activation, path, scope, extent.end_byte()));
        }
    }

    /// Binds every name a destructuring pattern introduces.
    fn bind_pattern(&mut self, pattern: Node<'_>) {
        let kind = pattern.kind();
        if self.syntax.pattern_leaf.contains(kind) {
            self.consume(pattern);
            let name = self.cx.text(pattern).to_owned();
            self.cx.bind_local(&name);
        } else if let Some(rule) = self
            .syntax
            .pattern_defaulted
            .iter()
            .find(|rule| rule.kind == kind)
        {
            if let Some(target) = field_or_first(pattern, rule) {
                self.bind_pattern(target);
            }
        } else if !self.syntax.pattern_skip.contains(kind) {
            self.consume(pattern);
            for index in 0..pattern.named_child_count() {
                if let Some(child) = pattern.named_child(index) {
                    self.bind_pattern(child);
                }
            }
        }
    }

    /// A name assigned: a local in a function, a field in a type, a variable or constant at module level.
    fn bind(&mut self, hit: &Hit<'_>, name_node: Node<'_>) {
        self.consume(name_node);
        let name = self.cx.text(name_node).to_owned();
        let module_kind = match &self.syntax.constant_name {
            Some(pattern) if pattern.is_match(&name) => NodeKind::Constant,
            _ => NodeKind::Variable,
        };
        let kind = match self.cx.scope_kind() {
            ScopeKind::Function => {
                self.cx.bind_local(&name);
                return;
            }
            ScopeKind::Type => NodeKind::Field,
            ScopeKind::Module => module_kind,
        };
        let known = self.cx.facts.defs.len();
        let path = self
            .cx
            .define(kind, &name, name_node, name_node, BTreeMap::new());
        if self.cx.facts.defs.len() > known {
            for declared in hit.nodes(|cap| matches!(cap, Cap::TypeRef)) {
                self.type_ref(hit, declared, &path);
            }
        }
    }

    fn reference(&mut self, hit: &Hit<'_>, node: Node<'_>, access: AccessKind) {
        let recv = hit.first(|cap| matches!(cap, Cap::Recv));
        let name = hit.first(|cap| matches!(cap, Cap::Name));
        // the identifier of a call is no variable, even when the call itself cannot be named
        if let (Some(_), Some(name)) = (recv, name) {
            self.consume(name);
        }
        let mut claimed = Vec::new();
        let resolved = match (recv, name) {
            (Some(recv), Some(name)) => self.chain_of(recv, &mut claimed).map(|(mut chain, _)| {
                chain.push(self.name_text(name));
                claimed.push(node);
                claimed.push(name);
                (chain, pos_of(name))
            }),
            (None, Some(name)) => self.chain_of(name, &mut claimed),
            _ => self.chain_of(node, &mut claimed),
        };
        let Some((mut chain, pos)) = resolved else {
            return;
        };
        if let Some(prefix) = self.property(hit, "prefix") {
            chain.insert(0, prefix.to_owned());
        }
        for part in claimed {
            self.consume(part);
        }
        self.consume(node);
        if self.property(hit, "declares_field").is_some()
            && let (Some(_), Some(name)) = (recv, name)
        {
            self.cx.declare_field_from_assignment(&chain, node, name);
            let owner = format!(
                "{}/{}",
                self.cx.enclosing_type().unwrap_or_default(),
                self.name_text(name)
            );
            for declared in hit.nodes(|cap| matches!(cap, Cap::TypeRef)) {
                self.type_ref(hit, declared, &owner);
            }
        }
        self.cx.access(chain, access, pos);
    }

    /// True when `node` lies inside a kind of node the plugin ignores (`modifiers`, or `parent>child`).
    fn is_ignored(&self, node: Node<'_>, kinds: &Ignored) -> bool {
        let mut child = node;
        while let Some(parent) = child.parent() {
            if kinds.kinds.contains(parent.kind())
                || kinds
                    .pairs
                    .contains(&(parent.kind().to_owned(), child.kind().to_owned()))
                || kinds.fields.iter().any(|(kind, field)| {
                    (kind == "*" || kind == parent.kind())
                        && parent
                            .child_by_field_name(field)
                            .is_some_and(|held| held.id() == child.id())
                })
            {
                return true;
            }
            child = parent;
        }
        false
    }

    /// True for the `b` of `a.b`: a member name, never a variable.
    fn is_property(&self, node: Node<'_>) -> bool {
        let Some(parent) = node.parent() else {
            return false;
        };
        self.syntax.member.iter().any(|rule| {
            rule.kind == parent.kind()
                && parent
                    .child_by_field_name(&rule.property)
                    .is_some_and(|property| property.id() == node.id())
        })
    }

    /// True for a segment of a qualified name (`a` of `a::b`), read with the whole name.
    fn is_part_of_path(&self, node: Node<'_>) -> bool {
        node.parent()
            .is_some_and(|parent| self.syntax.path.contains(parent.kind()))
    }

    /// Opens the scope of `extent` under the name of the type in `@name`, without defining it.
    fn open_named_scope(&mut self, hit: &Hit<'_>, extent: Node<'_>) {
        let Some(name) = hit.first(|cap| matches!(cap, Cap::Name)) else {
            return;
        };
        let Some(last) = self.segments(name).and_then(|path| path.last().cloned()) else {
            return;
        };
        let scope = match self.property(hit, "scope") {
            Some("function") => ScopeKind::Function,
            _ => ScopeKind::Type,
        };
        self.pending
            .push((extent.start_byte(), last, scope, extent.end_byte()));
    }

    /// Expands an import tree into one import per leaf.
    fn flatten_imports(&self, node: Node<'_>, prefix: &mut Vec<String>, out: &mut Vec<Import>) {
        let tree = &self.syntax.imports;
        let kind = node.kind();
        if let Some(rule) = tree.aliased.iter().find(|rule| rule.kind == kind) {
            let alias = node
                .child_by_field_name(&rule.alias)
                .map(|alias| self.cx.text(alias).to_owned());
            if let Some(path) = node
                .child_by_field_name(&rule.path)
                .and_then(|path| self.segments(path))
            {
                out.push(self.import_leaf(prefix, &path, alias));
            }
        } else if tree.wildcard.iter().any(|wildcard| wildcard == kind) {
            if let Some(path) = node.named_child(0).and_then(|path| self.segments(path)) {
                let module = prefix
                    .iter()
                    .chain(path.iter())
                    .cloned()
                    .collect::<Vec<_>>();
                out.push(Import {
                    module: module.join(&tree.separator),
                    names: vec![ImportedName {
                        name: "*".to_owned(),
                        alias: None,
                    }],
                    alias: None,
                });
            }
        } else if let Some(rule) = tree.scoped.iter().find(|rule| rule.kind == kind) {
            let base = node
                .child_by_field_name(&rule.path)
                .and_then(|path| self.segments(path))
                .unwrap_or_default();
            let depth = prefix.len();
            prefix.extend(base);
            if let Some(list) = node.child_by_field_name(&rule.list) {
                self.flatten_imports(list, prefix, out);
            }
            prefix.truncate(depth);
        } else if tree.list.iter().any(|list| list == kind) {
            for index in 0..node.named_child_count() {
                if let Some(child) = node.named_child(index) {
                    self.flatten_imports(child, prefix, out);
                }
            }
        } else if let Some(path) = self.segments(node) {
            out.push(self.import_leaf(prefix, &path, None));
        }
    }

    /// One imported item (`prefix::path`), or a whole module when the path ends with the plugin's `own` name.
    fn import_leaf(&self, prefix: &[String], path: &[String], alias: Option<String>) -> Import {
        let tree = &self.syntax.imports;
        let mut full: Vec<String> = prefix.iter().chain(path.iter()).cloned().collect();
        let join = |segments: &[String]| segments.join(&tree.separator);
        if full.len() > 1 && !tree.own.is_empty() && full.last() == Some(&tree.own) {
            full.pop();
            return Import {
                module: join(&full),
                names: Vec::new(),
                alias,
            };
        }
        match full.pop() {
            Some(name) if !full.is_empty() => Import {
                module: join(&full),
                names: vec![ImportedName { name, alias }],
                alias: None,
            },
            Some(name) => Import {
                module: name,
                names: Vec::new(),
                alias,
            },
            None => Import {
                module: String::new(),
                names: Vec::new(),
                alias,
            },
        }
    }

    /// Segments of a type name: `Map.Entry<K, V>` -> `["Map", "Entry"]`.
    fn segments(&self, node: Node<'_>) -> Option<Vec<String>> {
        let kind = node.kind();
        if self.syntax.type_leaf.contains(kind) {
            return Some(vec![self.cx.text(node).to_owned()]);
        }
        if self.syntax.type_path.contains(kind) {
            let mut path = Vec::new();
            for index in 0..node.named_child_count() {
                if let Some(part) = node
                    .named_child(index)
                    .and_then(|child| self.segments(child))
                {
                    path.extend(part);
                }
            }
            return (!path.is_empty()).then_some(path);
        }
        if self.syntax.type_wrapper.contains(kind) {
            return (0..node.named_child_count())
                .filter_map(|index| node.named_child(index))
                .find_map(|child| self.segments(child));
        }
        None
    }

    /// `a`, `this.a.b`, `Type.CONST`, `new Foo().bar` as a name chain, with the position of its last identifier.
    /// `claimed` collects the nodes the chain is made of.
    fn chain_of<'t>(
        &self,
        node: Node<'t>,
        claimed: &mut Vec<Node<'t>>,
    ) -> Option<(Vec<String>, Pos)> {
        let kind = node.kind();
        if self.syntax.leaf.contains(kind) {
            claimed.push(node);
            return Some((vec![self.cx.text(node).to_owned()], pos_of(node)));
        }
        if let Some(rule) = self.syntax.member.iter().find(|rule| rule.kind == kind) {
            let object = node.child_by_field_name(&rule.object)?;
            let property = node.child_by_field_name(&rule.property)?;
            let (mut chain, _) = self.chain_of(object, claimed)?;
            chain.push(self.name_text(property));
            claimed.push(node);
            claimed.push(property);
            return Some((chain, pos_of(property)));
        }
        if self.syntax.path.contains(kind) {
            let path = self.segments(node)?;
            claimed.push(node);
            let located = self
                .syntax
                .path_name
                .as_deref()
                .and_then(|field| node.child_by_field_name(field))
                .unwrap_or(node);
            return Some((path, pos_of(located)));
        }
        if let Some(rule) = self.syntax.created.iter().find(|rule| rule.kind == kind) {
            let created = field_or_first(node, rule)?;
            return Some((self.segments(created)?, pos_of(created)));
        }
        if let Some(rule) = self.syntax.unwrap.iter().find(|rule| rule.kind == kind) {
            let chain = self.chain_of(field_or_first(node, rule)?, claimed)?;
            claimed.push(node);
            return Some(chain);
        }
        // a type name used as an expression (`List<String>::of`)
        self.segments(node).map(|path| {
            claimed.push(node);
            (path, pos_of(node))
        })
    }

    fn import(&mut self, hit: &Hit<'_>, node: Node<'_>) {
        let separator = self
            .property(hit, "import.separator")
            .unwrap_or(".")
            .to_owned();
        let Some(module_node) = hit.first(|cap| matches!(cap, Cap::ImportModule)) else {
            return;
        };
        let mut module = self.module_segments(module_node);
        if module.is_empty() {
            return;
        }
        let mut names: Vec<ImportedName> = Vec::new();
        let mut alias = None;
        let mut captured: Vec<(Cap, Node<'_>)> = hit
            .caps
            .iter()
            .filter(|(cap, _)| {
                matches!(
                    cap,
                    Cap::ImportName | Cap::ImportAlias | Cap::ImportWildcard | Cap::ImportDefault
                )
            })
            .copied()
            .collect();
        captured.sort_by_key(|(_, node)| node.start_byte());
        for (cap, part) in captured {
            let text = self.cx.text(part).to_owned();
            match cap {
                Cap::ImportName => names.push(ImportedName {
                    name: text,
                    alias: None,
                }),
                Cap::ImportDefault => names.push(ImportedName {
                    name: "default".to_owned(),
                    alias: Some(text),
                }),
                Cap::ImportWildcard => names.push(ImportedName {
                    name: "*".to_owned(),
                    alias: None,
                }),
                Cap::ImportAlias => match names.last_mut() {
                    Some(last) if last.alias.is_none() => last.alias = Some(text),
                    _ => alias = Some(text),
                },
                _ => {}
            }
        }
        if names.is_empty() && self.property(hit, "import.name_from_module").is_some() {
            names.push(ImportedName {
                name: module[module.len() - 1].clone(),
                alias: None,
            });
        }
        if self.property(hit, "import.member_of_module").is_some() && module.len() > 1 {
            let member = module.pop().unwrap_or_default();
            names.push(ImportedName {
                name: member,
                alias: None,
            });
        }
        self.consume(node);
        let module = module.join(&separator);
        let group = self.property(hit, "import.group").unwrap_or("").to_owned();
        let key = (
            node.start_byte(),
            node.end_byte(),
            format!("{group}\0{module}"),
        );
        if let Some(&index) = self.imports.get(&key) {
            let known = &mut self.cx.facts.imports[index];
            known.names.extend(names);
            known.alias = known.alias.take().or(alias);
            return;
        }
        self.imports.insert(key, self.cx.facts.imports.len());
        self.cx.import(Import {
            module,
            names,
            alias,
        });
    }

    /// The segments of a module as written: a dotted path, or a string literal without its quotes.
    fn module_segments(&self, node: Node<'_>) -> Vec<String> {
        if let Some(path) = self.segments(node) {
            return path;
        }
        let text = self.cx.text(node);
        let text = text.trim_matches(|c| c == '"' || c == '\'' || c == '`' || c == '<' || c == '>');
        if text.is_empty() {
            Vec::new()
        } else {
            vec![text.to_owned()]
        }
    }
}

fn field_or_first<'t>(node: Node<'t>, rule: &FieldRule) -> Option<Node<'t>> {
    match &rule.field {
        Some(field) => node.child_by_field_name(field),
        None => node.named_child(0),
    }
}

fn attribute(value: &str) -> AttrValue {
    match value {
        "true" => AttrValue::Bool(true),
        "false" => AttrValue::Bool(false),
        other => other
            .parse()
            .map_or_else(|_| AttrValue::Text(other.to_owned()), AttrValue::Number),
    }
}
