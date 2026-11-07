//! Uses of names: reads, writes and calls, and the chains they are written as.

use super::*;

impl Run<'_, '_, '_> {
    pub(super) fn reference(&mut self, hit: &Hit<'_>, node: Node<'_>, access: AccessKind) {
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
    pub(super) fn is_ignored(&self, node: Node<'_>, kinds: &Ignored) -> bool {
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
    pub(super) fn is_property(&self, node: Node<'_>) -> bool {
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
    pub(super) fn is_part_of_path(&self, node: Node<'_>) -> bool {
        node.parent()
            .is_some_and(|parent| self.syntax.path.contains(parent.kind()))
    }

    /// Segments of a type name: `Map.Entry<K, V>` -> `["Map", "Entry"]`.
    pub(super) fn segments(&self, node: Node<'_>) -> Option<Vec<String>> {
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
    pub(super) fn chain_of<'t>(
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
}
