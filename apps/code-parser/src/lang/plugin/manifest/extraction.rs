//! The syntax tables the extractor reads a tree with.

use super::*;

/// How the syntax tree becomes facts.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Extraction {
    /// Tree-sitter query files, relative to the plugin; their captures are described in the plugin documentation.
    #[serde(default)]
    pub queries: Vec<String>,
    /// How a name written in the source (`a.b.c`) is read from an expression.
    #[serde(default)]
    pub names: NameSyntax,
    /// How a type name is read from a type annotation.
    #[serde(default)]
    pub types: TypeSyntax,
    /// Node kinds whose content yields nothing at all. `parent>child` limits it to a child kind of a parent kind,
    /// `parent.field` to the content of a field.
    #[serde(default)]
    pub ignore: Vec<String>,
    /// Node kinds whose content holds no references (annotations, comments), though it may hold definitions.
    #[serde(default)]
    pub ignore_references: Vec<String>,
    /// How destructuring patterns bind names (`@local.pattern`).
    #[serde(default)]
    pub patterns: PatternSyntax,
    /// How the name a declaration introduces is found in its declarator (`int *x[3]` introduces `x`).
    #[serde(default)]
    pub declarators: DeclaratorSyntax,
    /// How nested import statements (`use a::{b, c as d}`) are flattened (`@import.tree`).
    #[serde(default)]
    pub imports: ImportTree,
    /// Characters removed from the start of the names of members (`#` of the private members of JavaScript).
    #[serde(default)]
    pub trim_names: String,
    /// Built-in processors for what queries cannot say, by name.
    #[serde(default)]
    pub processors: Vec<String>,
}

/// The declarators of C-like languages: a declared name wrapped in pointers, arrays and parentheses.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeclaratorSyntax {
    /// Nodes that are the declared name.
    #[serde(default)]
    pub leaf: Vec<String>,
    /// Nodes holding a declarator in their `declarator` field (or first child).
    #[serde(default)]
    pub wrapper: Vec<String>,
    /// Wrappers that declare a function (`f(int)`): what they hold is no data.
    #[serde(default)]
    pub callable: Vec<String>,
}

/// The grammar of import trees, whose leaves are joined with the prefixes of the groups around them.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportTree {
    /// Joins the segments of a module (`::`).
    #[serde(default)]
    pub separator: String,
    /// `{a, b}`: the children are imported.
    #[serde(default)]
    pub list: Vec<String>,
    /// `prefix::{a, b}`.
    #[serde(default)]
    pub scoped: Vec<ScopedRule>,
    /// `path as alias`.
    #[serde(default)]
    pub aliased: Vec<AliasRule>,
    /// `prefix::*`: the first named child is the prefix.
    #[serde(default)]
    pub wildcard: Vec<String>,
    /// A path ending with this name stands for its module (`self`).
    #[serde(default)]
    pub own: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScopedRule {
    pub kind: String,
    pub path: String,
    pub list: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AliasRule {
    pub kind: String,
    pub path: String,
    pub alias: String,
}

/// Node kinds that make up a dotted name in an expression.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NameSyntax {
    /// Nodes that are a single name (`identifier`, `this`).
    #[serde(default)]
    pub leaf: Vec<String>,
    /// `object.property`.
    #[serde(default)]
    pub member: Vec<MemberRule>,
    /// Nodes holding a type name, read as in `types` (`a.b.C`, `a::b`).
    #[serde(default)]
    pub path: Vec<String>,
    /// The field of a qualified name holding its last segment: where the name is located (default: the whole name).
    #[serde(default)]
    pub path_name: Option<String>,
    /// `new Type(..)` designates `Type`.
    #[serde(default)]
    pub created: Vec<FieldRule>,
    /// Wrappers that stand for what they hold: `a[0]`, `(a)`, `(T) a`.
    #[serde(default)]
    pub unwrap: Vec<FieldRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemberRule {
    pub kind: String,
    pub object: String,
    pub property: String,
}

/// A node kind and the field holding what matters (`None`: the first named child).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldRule {
    pub kind: String,
    #[serde(default)]
    pub field: Option<String>,
}

/// What binds names in a pattern: the pattern is walked down to these.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PatternSyntax {
    /// Nodes that are a bound name.
    #[serde(default)]
    pub leaf: Vec<String>,
    /// `name = default`: only the field holding the name binds.
    #[serde(default)]
    pub defaulted: Vec<FieldRule>,
    /// Nodes holding no bound name (type annotations).
    #[serde(default)]
    pub skip: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TypeSyntax {
    /// Nodes that are a single type name.
    #[serde(default)]
    pub leaf: Vec<String>,
    /// Qualified names: the segments of the children, in order.
    #[serde(default)]
    pub path: Vec<String>,
    /// Wrappers whose first type child is the type (`List<T>`, `T[]`).
    #[serde(default)]
    pub wrapper: Vec<String>,
}
