//! The tables a compiled query is read with: what to ignore, the syntax of the language, and the meaning of each capture.

use super::*;

/// Node kinds, `parent>child` pairs of kinds, or `parent.field` pairs of a kind and a field, whose content is ignored.
#[derive(Debug, Default)]
pub struct Ignored {
    pub(super) kinds: HashSet<String>,
    pub(super) pairs: HashSet<(String, String)>,
    pub(super) fields: Vec<(String, String)>,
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
pub(super) enum Cap {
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
    pub(super) caps: Vec<Cap>,
    pub(super) props: Vec<HashMap<String, String>>,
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
pub(super) fn def_kind(name: &str) -> Result<Option<NodeKind>, String> {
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
