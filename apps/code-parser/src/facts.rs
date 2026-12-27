//! Language-neutral facts extracted from one source file. Extractors fill them from a syntax tree,
//! the resolver turns the facts of all files into graph nodes and edges.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::graph::{AttrValue, EdgeKind, NodeKind};
use crate::language::Lang;

/// Zero-based position of a token, columns counted in bytes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub struct Pos {
    pub line: u32,
    pub col: u32,
}

/// A definition. `path` nests with `/` (`Class/method`, `outer/inner`) and is local to the file.
#[derive(Debug, Clone, PartialEq)]
pub struct Def {
    pub path: String,
    pub kind: NodeKind,
    pub name: String,
    /// Path of the enclosing definition; `None` for top-level ones.
    pub parent: Option<String>,
    /// One-based first and last lines.
    pub line: u32,
    pub end_line: u32,
    /// Where the name is written, to match SCIP occurrences.
    pub name_pos: Pos,
    pub attrs: BTreeMap<String, AttrValue>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessKind {
    Read,
    Write,
    Call,
}

/// A use of a name inside `owner` (a function or method path; empty for module-level code).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Access {
    pub owner: String,
    /// `["self", "items", "append"]`, `["helper"]`, `["Config", "load"]`.
    pub chain: Vec<String>,
    pub kind: AccessKind,
    /// Position of the last identifier of the chain.
    pub pos: Pos,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportedName {
    pub name: String,
    pub alias: Option<String>,
}

/// One import statement, with the module as written (`a.b`, `.x`, `./y`, `crate::z`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Import {
    pub module: String,
    /// Empty for a whole-module import.
    pub names: Vec<ImportedName>,
    /// Local name of a whole-module import (`import a as b`, `import * as ns`).
    pub alias: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Inherit {
    /// Path of the type that extends or implements.
    pub owner: String,
    pub target: Vec<String>,
    pub kind: EdgeKind,
}

/// The declared type of a field or variable.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypeRef {
    pub owner: String,
    pub target: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct FileFacts {
    /// Path relative to the parsed root, `/` separated.
    pub file: String,
    pub module: String,
    pub lang: Lang,
    pub lines: u32,
    /// True for `__init__.py`: the module is a package.
    pub is_package: bool,
    /// The file is a test file, by the rules of its language.
    pub is_test: bool,
    /// Rust only: module id segments of the crate root this file belongs to.
    pub crate_prefix: Vec<String>,
    pub defs: Vec<Def>,
    pub imports: Vec<Import>,
    pub accesses: Vec<Access>,
    /// Names bound inside each function (parameters, assignments, loop variables).
    pub locals: HashMap<String, HashSet<String>>,
    pub inherits: Vec<Inherit>,
    pub type_refs: Vec<TypeRef>,
}

impl FileFacts {
    pub fn new(file: String, module: String, lang: Lang, lines: u32) -> Self {
        Self {
            file,
            module,
            lang,
            lines,
            is_package: false,
            is_test: false,
            crate_prefix: Vec::new(),
            defs: Vec::new(),
            imports: Vec::new(),
            accesses: Vec::new(),
            locals: HashMap::new(),
            inherits: Vec::new(),
            type_refs: Vec::new(),
        }
    }

    pub fn def(&self, path: &str) -> Option<&Def> {
        self.defs.iter().find(|def| def.path == path)
    }

    pub fn def_mut(&mut self, path: &str) -> Option<&mut Def> {
        self.defs.iter_mut().find(|def| def.path == path)
    }

    pub fn add_def(&mut self, def: Def) {
        self.defs.push(def);
    }

    pub fn add_access(&mut self, access: Access) {
        self.accesses.push(access);
    }

    pub fn bind_local(&mut self, owner: String, name: &str) {
        self.locals
            .entry(owner)
            .or_default()
            .insert(name.to_owned());
    }

    /// Adds the import and gives its position.
    pub fn add_import(&mut self, import: Import) -> usize {
        self.imports.push(import);
        self.imports.len() - 1
    }

    /// Adds names, and an alias if there is none yet, to the import at `index`.
    pub fn merge_import(&mut self, index: usize, names: Vec<ImportedName>, alias: Option<String>) {
        let known = &mut self.imports[index];
        known.names.extend(names);
        known.alias = known.alias.take().or(alias);
    }

    pub fn add_inherit(&mut self, inherit: Inherit) {
        self.inherits.push(inherit);
    }

    pub fn add_type_ref(&mut self, type_ref: TypeRef) {
        self.type_refs.push(type_ref);
    }

    pub fn add_type_refs(&mut self, type_refs: impl IntoIterator<Item = TypeRef>) {
        self.type_refs.extend(type_refs);
    }
}

/// Node id of a definition: `module::path`.
pub fn node_id(module: &str, path: &str) -> String {
    format!("{module}::{path}")
}
