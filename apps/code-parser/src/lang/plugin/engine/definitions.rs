//! Definitions, bindings and type annotations found by the captures.

use super::*;

impl Run<'_, '_, '_> {
    /// The text of a name, without the prefix the plugin trims.
    pub(super) fn name_text(&self, node: Node<'_>) -> String {
        self.cx
            .text(node)
            .trim_start_matches(|c| self.syntax.trim_names.contains(c))
            .to_owned()
    }

    pub(super) fn consume(&mut self, node: Node<'_>) {
        self.consumed.insert((node.start_byte(), node.end_byte()));
    }

    pub(super) fn type_ref(&mut self, hit: &Hit<'_>, node: Node<'_>, owner: &str) {
        let _ = hit;
        self.deep_type_refs(node, owner);
    }

    /// Every name used in a type annotation: `Dict[str, Foo]` refers to `Dict`, `str` and `Foo`.
    pub(super) fn deep_type_refs(&mut self, node: Node<'_>, owner: &str) {
        let mut claimed = Vec::new();
        if let Some((target, _)) = self.chain_of(node, &mut claimed) {
            self.cx.facts.add_type_ref(TypeRef {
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
    pub(super) fn declared_name<'t>(&self, node: Node<'t>) -> Option<(Node<'t>, bool)> {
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
    pub(super) fn is_type_name(&self, name: &str) -> bool {
        name.chars().next().is_some_and(char::is_uppercase)
            || self
                .cx
                .facts
                .defs
                .iter()
                .any(|def| def.kind.is_type() && def.name == name)
    }

    pub(super) fn define(&mut self, hit: &Hit<'_>, extent: Node<'_>, kind: Option<NodeKind>) {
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
    pub(super) fn bind_pattern(&mut self, pattern: Node<'_>) {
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
    pub(super) fn bind(&mut self, hit: &Hit<'_>, name_node: Node<'_>) {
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

    /// Opens the scope of `extent` under the name of the type in `@name`, without defining it.
    pub(super) fn open_named_scope(&mut self, hit: &Hit<'_>, extent: Node<'_>) {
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
}
