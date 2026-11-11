//! Turns the facts of every file into the graph: symbol tables, import bindings and the resolution
//! of each access to the definition it designates.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::facts::{Access, AccessKind, FileFacts, Import, Pos, node_id};
use crate::graph::{
    AttrValue, Confidence, EdgeKind, GraphBuilder, Loc, Meta, Node, NodeKind, Origin, TEST_ATTR,
};
use crate::lang::Lang;
use crate::lang::manifest::Resolution as Family;
use crate::library::library_of;
use crate::scip::{ScipIndex, ScipLookup};

const MAX_HOPS: usize = 6;
/// How many leading qualifiers of a name are skipped to find a global definition (`ns::Foo::bar`).
const MAX_QUALIFIERS: usize = 4;
const C_LIKE_EXTENSIONS: [&str; 22] = [
    "h", "hh", "hpp", "hxx", "inl", "ipp", "tpp", "c", "cc", "cpp", "cxx", "slang", "hlsl",
    "hlsli", "glsl", "vert", "frag", "geom", "comp", "tesc", "tese", "slangh",
];

/// What an imported local name stands for.
#[derive(Debug, Clone)]
enum Binding {
    /// A whole module (internal).
    Module(String),
    /// A member of an internal module; `or_module` falls back to the module itself (default imports).
    Member {
        module: String,
        name: String,
        or_module: bool,
    },
    /// Anything outside the parsed tree.
    External,
}

enum ModuleRef {
    Internal(String),
    External(String),
    Unresolved,
}

/// A place reached while following a name chain.
#[derive(Debug, Clone)]
struct Cur {
    id: String,
    kind: NodeKind,
    is_module: bool,
}

impl Cur {
    fn module(id: &str) -> Self {
        Self {
            id: id.to_owned(),
            kind: NodeKind::Module,
            is_module: true,
        }
    }
}

/// How a chain resolved: the definitions passed through, and the names left unresolved at the end.
struct Resolution {
    path: Vec<Cur>,
    rest: usize,
    heuristic: bool,
}

struct Index<'a> {
    files: &'a [FileFacts],
    module_files: HashMap<&'a str, usize>,
    /// Every dotted prefix of a module id (packages without an `__init__`, folders...).
    prefixes: HashSet<String>,
    /// Suffix of a module id -> the module ids ending with it.
    suffixes: HashMap<String, Vec<String>>,
    top_level: HashMap<String, HashMap<String, String>>,
    members: HashMap<String, HashMap<String, String>>,
    kinds: HashMap<String, NodeKind>,
    /// The language each definition is written in: names never resolve from one language to another.
    langs: HashMap<String, Lang>,
    parents: HashMap<String, String>,
    members_by_name: HashMap<String, Vec<String>>,
    bindings: Vec<HashMap<String, Binding>>,
    bases: HashMap<String, Vec<String>>,
    field_types: HashMap<String, String>,
    def_at: HashMap<(&'a str, u32, u32), String>,
    /// Top-level definitions by name, for the languages where a name need not be imported (headers, same package).
    globals: HashMap<String, Vec<String>>,
}

/// Builds the graph of a set of parsed files, optionally refined with SCIP indexes.
pub fn build_graph(
    files: &[FileFacts],
    scip: Option<&ScipIndex>,
    meta: Meta,
) -> crate::graph::CodeGraph {
    let mut index = Index::new(files);
    index.bind_imports();
    index.resolve_inheritance();

    let mut builder = GraphBuilder::default();
    index.add_nodes(&mut builder);
    index.add_edges(&mut builder, scip);
    builder.finish(meta)
}

impl<'a> Index<'a> {
    fn new(files: &'a [FileFacts]) -> Self {
        let mut index = Self {
            files,
            module_files: HashMap::new(),
            prefixes: HashSet::new(),
            suffixes: HashMap::new(),
            top_level: HashMap::new(),
            members: HashMap::new(),
            kinds: HashMap::new(),
            langs: HashMap::new(),
            parents: HashMap::new(),
            members_by_name: HashMap::new(),
            bindings: vec![HashMap::new(); files.len()],
            bases: HashMap::new(),
            field_types: HashMap::new(),
            def_at: HashMap::new(),
            globals: HashMap::new(),
        };
        index.index_modules();
        index.index_definitions();
        index
    }

    fn index_modules(&mut self) {
        for (position, file) in self.files.iter().enumerate() {
            self.module_files
                .entry(file.module.as_str())
                .or_insert(position);
            let segments: Vec<&str> = file.module.split('.').collect();
            for end in 1..segments.len() {
                self.prefixes.insert(segments[..end].join("."));
            }
        }
        let known: Vec<String> = self
            .module_files
            .keys()
            .map(|id| (*id).to_owned())
            .chain(self.prefixes.iter().cloned())
            .collect();
        for id in known {
            let segments: Vec<&str> = id.split('.').collect();
            for start in 0..segments.len() {
                self.suffixes
                    .entry(segments[start..].join("."))
                    .or_default()
                    .push(id.clone());
            }
        }
    }

    fn module_exists(&self, id: &str) -> bool {
        self.module_files.contains_key(id) || self.prefixes.contains(id)
    }

    fn index_definitions(&mut self) {
        let mut orphans: Vec<(String, String, String, Lang)> = Vec::new();
        let mut types_by_name: HashMap<String, Vec<String>> = HashMap::new();

        for file in self.files {
            let paths: HashSet<&str> = file.defs.iter().map(|def| def.path.as_str()).collect();
            for def in &file.defs {
                let id = node_id(&file.module, &def.path);
                self.kinds.insert(id.clone(), def.kind);
                self.langs.insert(id.clone(), file.lang);
                self.def_at.insert(
                    (file.file.as_str(), def.name_pos.line, def.name_pos.col),
                    id.clone(),
                );
                if def.kind.is_type() && def.parent.is_none() {
                    types_by_name
                        .entry(def.name.clone())
                        .or_default()
                        .push(id.clone());
                }

                match &def.parent {
                    None => {
                        if file.lang.has_global_scope() {
                            self.globals
                                .entry(def.name.clone())
                                .or_default()
                                .push(id.clone());
                        }
                        self.top_level
                            .entry(file.module.clone())
                            .or_default()
                            .entry(def.name.clone())
                            .or_insert(id);
                    }
                    Some(parent) if paths.contains(parent.as_str()) => {
                        let parent_id = node_id(&file.module, parent);
                        self.attach(&parent_id, &def.name, &id);
                    }
                    Some(parent) => {
                        let type_name = parent.rsplit('/').next().unwrap_or(parent).to_owned();
                        orphans.push((id, type_name, def.name.clone(), file.lang));
                    }
                }
            }
        }

        // members of a type declared elsewhere (`impl Foo` in another file): attach when unambiguous
        for (id, type_name, name, lang) in orphans {
            let same_language: Vec<&String> = types_by_name
                .get(&type_name)
                .into_iter()
                .flatten()
                .filter(|candidate| self.langs.get(*candidate) == Some(&lang))
                .collect();
            match same_language.as_slice() {
                [only] => {
                    let owner = (*only).clone();
                    self.attach(&owner, &name, &id);
                }
                _ => {
                    let module = id.split_once("::").map(|(module, _)| module.to_owned());
                    if let Some(module) = module {
                        self.parents.insert(id, module);
                    }
                }
            }
        }
    }

    fn attach(&mut self, parent_id: &str, name: &str, id: &str) {
        self.members
            .entry(parent_id.to_owned())
            .or_default()
            .entry(name.to_owned())
            .or_insert_with(|| id.to_owned());
        self.parents.insert(id.to_owned(), parent_id.to_owned());
        self.members_by_name
            .entry(name.to_owned())
            .or_default()
            .push(id.to_owned());
    }
}

mod emit;
mod imports;
mod modules;
mod names;

fn starts_upper(segment: &str) -> bool {
    segment.chars().next().is_some_and(char::is_uppercase)
}

#[cfg(test)]
mod tests;
