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

mod definitions;
mod imports;
mod plan;
mod program;
mod references;

pub use self::plan::extract;
pub use self::program::{Ignored, Program, Syntax};
use self::{plan::*, program::*};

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
                self.cx.facts.add_inherit(Inherit {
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
