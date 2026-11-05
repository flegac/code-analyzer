//! The description of a language plugin: pure data, read from `plugin.json`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Name of the manifest inside a plugin folder or archive.
pub const MANIFEST_FILE: &str = "plugin.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    /// Lowercase identifier, unique among plugins: what documents and requests call the language.
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub description: String,
    /// Other names accepted where a language is asked for (`js` for `typescript`).
    #[serde(default)]
    pub aliases: Vec<String>,
    pub files: Files,
    pub grammar: Grammar,
    /// How a language server is reached, as the Language Server Protocol clients expect it.
    #[serde(default)]
    pub lsp: Option<Lsp>,
    #[serde(default)]
    pub conventions: Conventions,
    #[serde(default)]
    pub module: ModuleNaming,
    #[serde(default)]
    pub resolution: Resolution,
    pub extraction: Extraction,
}

/// Which files belong to the language.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Files {
    /// Extensions without the dot.
    #[serde(default)]
    pub extensions: Vec<String>,
    /// Whole file names (`Makefile`).
    #[serde(default)]
    pub names: Vec<String>,
    /// File name suffixes that are not sources even though their extension matches (`.d.ts`).
    #[serde(default)]
    pub exclude_suffixes: Vec<String>,
}

/// The tree-sitter grammar, compiled to WebAssembly.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grammar {
    /// Path of the `.wasm` file inside the plugin.
    pub wasm: String,
    /// Name of the grammar, as in `tree_sitter_<name>`.
    pub name: String,
    /// Other grammars for some of the extensions (TSX next to TypeScript).
    #[serde(default)]
    pub variants: Vec<GrammarVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GrammarVariant {
    pub extensions: Vec<String>,
    pub wasm: String,
    pub name: String,
}

/// Language Server Protocol side of a language: the identifiers a client sends, and the server to run.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lsp {
    /// `languageId` of `textDocument/didOpen`.
    pub language_id: String,
    /// `DocumentSelector` the server registers for.
    #[serde(default)]
    pub document_selector: Vec<DocumentFilter>,
    #[serde(default)]
    pub server: Option<LspServer>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocumentFilter {
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub scheme: Option<String>,
    /// A glob such as `**/*.java`.
    #[serde(default)]
    pub pattern: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LspServer {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// `stdio` (default), `socket` or `pipe`.
    #[serde(default = "stdio")]
    pub transport: String,
    #[serde(default)]
    pub initialization_options: Value,
}

fn stdio() -> String {
    "stdio".to_owned()
}

/// What the resolver needs to know about the language to link names.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Conventions {
    /// Names designating the enclosing instance or type (`self`, `this`).
    #[serde(default)]
    pub self_names: Vec<String>,
    /// Methods that modify their receiver, so `self.items.push(x)` writes `items`.
    #[serde(default)]
    pub mutators: Vec<String>,
    /// A bare name inside a method may be a member of the enclosing type.
    #[serde(default)]
    pub implicit_this: bool,
    /// A name not imported can still be a definition of another file (same package, header).
    #[serde(default)]
    pub global_scope: bool,
    /// A regular expression: assigned names matching it are constants (`MAX_SIZE`).
    #[serde(default)]
    pub constant_name: Option<String>,
}

/// How a file path becomes a module id.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModuleNaming {
    #[serde(default)]
    pub strategy: ModuleStrategy,
    /// Suffixes removed from the path, the first that matches (`.d.ts` before `.ts`).
    #[serde(default)]
    pub strip_suffixes: Vec<String>,
    #[serde(default = "dot")]
    pub separator: String,
    /// Keep the extension in the module (`foo.h` and `foo.cpp` are two modules).
    #[serde(default)]
    pub keep_extension: bool,
    /// File stems standing for their folder (`__init__`): the module is then a package.
    #[serde(default)]
    pub index_files: Vec<String>,
}

fn dot() -> String {
    ".".to_owned()
}

impl Default for ModuleNaming {
    fn default() -> Self {
        Self {
            strategy: ModuleStrategy::default(),
            strip_suffixes: Vec::new(),
            separator: dot(),
            keep_extension: false,
            index_files: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ModuleStrategy {
    /// The path with its extension removed, `/` replaced by the separator.
    #[default]
    Path,
    /// Cargo crates and modules: the nearest `Cargo.toml` roots the crate, `mod.rs` and `lib.rs` stand for folders.
    RustCargo,
}

/// How imports are mapped onto files and definitions: the conventions of the language's ecosystem,
/// implemented by the resolver.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Resolution {
    /// Names are looked up in the file, then in the whole project when the language has a global scope.
    #[default]
    Generic,
    Python,
    Typescript,
    Rust,
    Java,
    /// `#include` of C, C++, GLSL and Slang.
    CInclude,
    Sql,
}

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

impl Manifest {
    /// Checks what the loader relies on, so an invalid plugin is refused with a reason.
    pub fn validate(&self) -> Result<(), String> {
        let valid_id = !self.id.is_empty()
            && self
                .id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
        if !valid_id {
            return Err(format!(
                "plugin id {:?} must be lowercase letters, digits, '-' or '_'",
                self.id
            ));
        }
        if self.files.extensions.is_empty() && self.files.names.is_empty() {
            return Err("files.extensions or files.names must name at least one file".to_owned());
        }
        if self.extraction.queries.is_empty() && self.extraction.processors.is_empty() {
            return Err("extraction.queries must list at least one query file".to_owned());
        }
        if let Some(unknown) = self
            .extraction
            .processors
            .iter()
            .find(|name| !super::processors::names().any(|known| known == name.as_str()))
        {
            return Err(format!("unknown processor {unknown:?}"));
        }
        if let Some(pattern) = &self.conventions.constant_name {
            regex::Regex::new(pattern)
                .map_err(|error| format!("conventions.constantName: {error}"))?;
        }
        let mut seen: BTreeMap<&str, ()> = BTreeMap::new();
        for variant in &self.grammar.variants {
            for extension in &variant.extensions {
                if seen.insert(extension, ()).is_some() {
                    return Err(format!(
                        "extension {extension:?} is in two grammar variants"
                    ));
                }
            }
        }
        Ok(())
    }
}
