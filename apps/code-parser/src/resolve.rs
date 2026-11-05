//! Turns the facts of every file into the graph: symbol tables, import bindings and the resolution
//! of each access to the definition it designates.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::facts::{Access, AccessKind, FileFacts, Import, Pos, node_id};
use crate::graph::{
    AttrValue, Confidence, EdgeKind, GraphBuilder, Loc, Meta, Node, NodeKind, Origin,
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
        let mut orphans: Vec<(String, String, String)> = Vec::new();
        let mut types_by_name: HashMap<String, Vec<String>> = HashMap::new();

        for file in self.files {
            let paths: HashSet<&str> = file.defs.iter().map(|def| def.path.as_str()).collect();
            for def in &file.defs {
                let id = node_id(&file.module, &def.path);
                self.kinds.insert(id.clone(), def.kind);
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
                        orphans.push((id, type_name, def.name.clone()));
                    }
                }
            }
        }

        // members of a type declared elsewhere (`impl Foo` in another file): attach when unambiguous
        for (id, type_name, name) in orphans {
            match types_by_name.get(&type_name).map(Vec::as_slice) {
                Some([only]) => {
                    let owner = only.clone();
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

    // ---- imports -------------------------------------------------------------------------------

    fn bind_imports(&mut self) {
        let files = self.files;
        for (position, file) in files.iter().enumerate() {
            let mut bindings = HashMap::new();
            for import in &file.imports {
                self.bind_import(file, import, &mut bindings);
            }
            self.bindings[position] = bindings;
        }
    }

    fn bind_import(&self, file: &FileFacts, import: &Import, out: &mut HashMap<String, Binding>) {
        let (module, leftover) = self.resolve_module(file, &import.module);

        if import.names.is_empty() {
            let local = import
                .alias
                .clone()
                .or_else(|| default_local_name(file.lang, &import.module));
            let Some(local) = local else { return };
            let binding = match &module {
                ModuleRef::Internal(id) if leftover.is_empty() => Binding::Module(
                    self.binding_module(file, &import.module, id, import.alias.is_some()),
                ),
                ModuleRef::Internal(id) => Binding::Member {
                    module: id.clone(),
                    name: leftover[0].clone(),
                    or_module: false,
                },
                _ => Binding::External,
            };
            out.insert(local, binding);
            return;
        }

        for imported in &import.names {
            if imported.name == "*" {
                continue;
            }
            let local = imported
                .alias
                .clone()
                .unwrap_or_else(|| imported.name.clone());
            let binding = match &module {
                ModuleRef::Internal(id) if leftover.is_empty() => {
                    let submodule = format!("{id}.{}", imported.name);
                    if self.module_exists(&submodule) {
                        Binding::Module(submodule)
                    } else {
                        let default_import = imported.name == "default";
                        let name = if default_import {
                            local.clone()
                        } else {
                            imported.name.clone()
                        };
                        Binding::Member {
                            module: id.clone(),
                            name,
                            or_module: default_import,
                        }
                    }
                }
                ModuleRef::Internal(id) => Binding::Member {
                    module: id.clone(),
                    name: leftover[0].clone(),
                    or_module: false,
                },
                _ => Binding::External,
            };
            out.insert(local, binding);
        }
    }

    /// `import a.b.c` binds `a`; any other whole-module import binds the module itself.
    fn binding_module(&self, file: &FileFacts, raw: &str, resolved: &str, aliased: bool) -> String {
        if file.lang.resolution() == Family::Python
            && !aliased
            && !raw.starts_with('.')
            && let Some(first) = raw.split('.').next()
            && self.module_exists(first)
            && resolved.starts_with(first)
        {
            return first.to_owned();
        }
        resolved.to_owned()
    }

    /// Resolves the module of an import; the second value holds path segments left over
    /// once the longest internal module was matched (Rust `use` paths into items).
    fn resolve_module(&self, file: &FileFacts, raw: &str) -> (ModuleRef, Vec<String>) {
        match file.lang.resolution() {
            Family::Python => (self.resolve_python(file, raw), Vec::new()),
            Family::Typescript => (self.resolve_typescript(file, raw), Vec::new()),
            Family::Rust => self.resolve_rust(file, raw),
            Family::Java => (self.resolve_java(raw), Vec::new()),
            // SQL has no imports: the arm is only here to be total
            Family::CInclude | Family::Sql => (self.resolve_include(file, raw), Vec::new()),
            Family::Generic => (ModuleRef::External(raw.to_owned()), Vec::new()),
        }
    }

    fn unique_suffix(&self, dotted: &str) -> Option<String> {
        match self.suffixes.get(dotted).map(Vec::as_slice) {
            Some([only]) => Some(only.clone()),
            _ => None,
        }
    }

    fn resolve_python(&self, file: &FileFacts, raw: &str) -> ModuleRef {
        let level = raw.chars().take_while(|&c| c == '.').count();
        let name = &raw[level..];
        if level == 0 {
            if self.module_exists(name) {
                return ModuleRef::Internal(name.to_owned());
            }
            return match self.unique_suffix(name) {
                Some(id) => ModuleRef::Internal(id),
                None => ModuleRef::External(name.to_owned()),
            };
        }

        let mut base: Vec<&str> = file.module.split('.').collect();
        if !file.is_package {
            base.pop();
        }
        for _ in 1..level {
            base.pop();
        }
        if !name.is_empty() {
            base.extend(name.split('.'));
        }
        let id = base.join(".");
        if !id.is_empty() && self.module_exists(&id) {
            ModuleRef::Internal(id)
        } else {
            ModuleRef::Unresolved
        }
    }

    fn resolve_typescript(&self, file: &FileFacts, raw: &str) -> ModuleRef {
        let found = |candidate: String| -> Option<String> {
            if self.module_files.contains_key(candidate.as_str()) {
                return Some(candidate);
            }
            let index = format!("{candidate}.index");
            self.module_files
                .contains_key(index.as_str())
                .then_some(index)
        };

        if raw.starts_with('.') {
            let mut segments: Vec<&str> = file.file.split('/').collect();
            segments.pop();
            for part in raw.split('/') {
                match part {
                    "." | "" => {}
                    ".." => {
                        segments.pop();
                    }
                    other => segments.push(other),
                }
            }
            let joined = file.lang.strip_module_suffix(&segments.join("."));
            return match found(joined) {
                Some(id) => ModuleRef::Internal(id),
                None => ModuleRef::Unresolved,
            };
        }

        if raw.contains('/') {
            let dotted = file.lang.strip_module_suffix(raw).replace('/', ".");
            if let Some(id) = self.unique_suffix(&dotted).and_then(found) {
                return ModuleRef::Internal(id);
            }
        }
        ModuleRef::External(raw.to_owned())
    }

    /// `com.x.Foo` is the file of the class `Foo`, `com.x` a folder; a nested class (`com.x.Foo.Bar`) is found in its outer file.
    fn resolve_java(&self, raw: &str) -> ModuleRef {
        let mut segments: Vec<&str> = raw.split('.').collect();
        let found = |dotted: &str| {
            self.unique_suffix(dotted)
                .filter(|id| self.module_exists(id))
        };
        if let Some(id) = found(raw) {
            return ModuleRef::Internal(id);
        }
        while segments.len() > 1 && segments.last().is_some_and(|last| starts_upper(last)) {
            segments.pop();
            let outer = segments.join(".");
            if segments.last().is_some_and(|last| starts_upper(last))
                && let Some(id) = found(&outer)
            {
                return ModuleRef::Internal(id);
            }
        }
        ModuleRef::External(raw.to_owned())
    }

    /// An `#include` or Slang `import`, looked for beside the including file first, then anywhere in the project.
    fn resolve_include(&self, file: &FileFacts, raw: &str) -> ModuleRef {
        let module_named = |dotted: &str| -> Option<String> {
            if self.module_files.contains_key(dotted) {
                return Some(dotted.to_owned());
            }
            self.unique_suffix(dotted)
                .filter(|id| self.module_files.contains_key(id.as_str()))
        };
        let has_extension = raw
            .rsplit_once('.')
            .is_some_and(|(_, extension)| C_LIKE_EXTENSIONS.contains(&extension));
        let paths: Vec<String> = if has_extension || file.lang != Lang::Slang {
            vec![raw.to_owned()]
        } else {
            let path = raw.replace('.', "/");
            vec![format!("{path}.slang"), format!("{path}.hlsl")]
        };

        let mut folder: Vec<&str> = file.file.split('/').collect();
        folder.pop();
        for path in &paths {
            let mut beside = folder.clone();
            for part in path.split('/') {
                match part {
                    "." | "" => {}
                    ".." => {
                        beside.pop();
                    }
                    other => beside.push(other),
                }
            }
            if let Some(id) =
                module_named(&beside.join(".")).or_else(|| module_named(&path.replace('/', ".")))
            {
                return ModuleRef::Internal(id);
            }
        }
        ModuleRef::External(raw.to_owned())
    }

    fn resolve_rust(&self, file: &FileFacts, raw: &str) -> (ModuleRef, Vec<String>) {
        let mut parts = raw.split("::");
        let Some(first) = parts.next() else {
            return (ModuleRef::Unresolved, Vec::new());
        };
        let mut remaining: Vec<&str> = parts.collect();
        let current: Vec<&str> = if file.module == "crate" {
            Vec::new()
        } else {
            file.module.split('.').collect()
        };
        let crate_root: Vec<&str> = file.crate_prefix.iter().map(String::as_str).collect();

        let mut base: Vec<&str> = match first {
            "crate" => crate_root,
            "self" => current,
            "super" => {
                let mut parent = current;
                parent.pop();
                parent
            }
            other => {
                let mut as_child = current;
                as_child.push(other);
                if self.module_exists(&as_child.join(".")) {
                    as_child
                } else {
                    let mut as_sibling = crate_root;
                    as_sibling.push(other);
                    if self.module_exists(&as_sibling.join(".")) {
                        as_sibling
                    } else {
                        let mut external = vec![other];
                        external.extend(remaining);
                        return (ModuleRef::External(external.join(".")), Vec::new());
                    }
                }
            }
        };

        while remaining.first() == Some(&"super") {
            base.pop();
            remaining.remove(0);
        }

        // the crate root is named after its folder, or `crate` when the crate sits at the parsed root
        let root_id = if base.is_empty() {
            "crate".to_owned()
        } else {
            base.join(".")
        };
        let mut matched = Some(root_id).filter(|id| self.module_exists(id));
        let mut candidate = base.clone();
        let mut taken = 0;
        for segment in &remaining {
            candidate.push(*segment);
            let id = candidate.join(".");
            if !self.module_exists(&id) {
                break;
            }
            matched = Some(id);
            taken += 1;
        }
        match matched {
            Some(id) => (
                ModuleRef::Internal(id),
                remaining[taken..].iter().map(|s| (*s).to_owned()).collect(),
            ),
            None => (ModuleRef::Unresolved, Vec::new()),
        }
    }

    // ---- name lookup ---------------------------------------------------------------------------

    fn cur_of(&self, id: &str) -> Option<Cur> {
        self.kinds.get(id).map(|&kind| Cur {
            id: id.to_owned(),
            kind,
            is_module: false,
        })
    }

    fn binding_cur(&self, binding: &Binding, hops: usize) -> Option<Cur> {
        match binding {
            Binding::Module(id) => Some(Cur::module(id)),
            Binding::Member {
                module,
                name,
                or_module,
            } => self
                .module_member(module, name, hops + 1)
                .or_else(|| or_module.then(|| Cur::module(module))),
            Binding::External => None,
        }
    }

    /// A name defined in, imported by or nested under a module.
    fn module_member(&self, module: &str, name: &str, hops: usize) -> Option<Cur> {
        if hops > MAX_HOPS {
            return None;
        }
        if let Some(cur) = self
            .top_level
            .get(module)
            .and_then(|names| names.get(name))
            .and_then(|id| self.cur_of(id))
        {
            return Some(cur);
        }
        if let Some(&position) = self.module_files.get(module)
            && let Some(binding) = self.bindings[position].get(name)
            && let Some(cur) = self.binding_cur(binding, hops)
        {
            return Some(cur);
        }
        // Java: the file `Foo` holds the class `Foo`, whose members are the ones the file exports
        if let Some(stem) = module.rsplit('.').next()
            && let Some(primary) = self.top_level.get(module).and_then(|names| names.get(stem))
            && let Some(cur) = self.type_member(primary, name, hops + 1)
        {
            return Some(cur);
        }
        let submodule = format!("{module}.{name}");
        self.module_exists(&submodule)
            .then(|| Cur::module(&submodule))
    }

    /// A member of a type, looked up through its base types too.
    fn type_member(&self, type_id: &str, name: &str, depth: usize) -> Option<Cur> {
        if depth > MAX_HOPS {
            return None;
        }
        if let Some(cur) = self
            .members
            .get(type_id)
            .and_then(|members| members.get(name))
            .and_then(|id| self.cur_of(id))
        {
            return Some(cur);
        }
        self.bases
            .get(type_id)?
            .iter()
            .find_map(|base| self.type_member(base, name, depth + 1))
    }

    fn step(&self, cur: &Cur, name: &str) -> Option<Cur> {
        if cur.is_module {
            return self.module_member(&cur.id, name, 0);
        }
        match cur.kind {
            kind if kind.is_type() => self.type_member(&cur.id, name, 0),
            kind if kind.is_data() => {
                let field_type = self.field_types.get(&cur.id)?;
                self.type_member(field_type, name, 0)
            }
            _ => None,
        }
    }

    fn enclosing_type(&self, module: &str, owner: &str) -> Option<String> {
        if owner.is_empty() {
            return None;
        }
        let mut id = node_id(module, owner);
        for _ in 0..MAX_HOPS {
            if self.kinds.get(&id).is_some_and(|kind| kind.is_type()) {
                return Some(id);
            }
            id = self.parents.get(&id)?.clone();
        }
        None
    }

    /// Names bound in `owner` or in a function enclosing it shadow module-level names.
    fn is_local(file: &FileFacts, owner: &str, name: &str) -> bool {
        if owner.is_empty() {
            return false;
        }
        let mut path = owner;
        loop {
            if file
                .locals
                .get(path)
                .is_some_and(|names| names.contains(name))
            {
                return true;
            }
            match path.rfind('/') {
                Some(cut) => path = &path[..cut],
                None => return false,
            }
        }
    }

    /// Follows `chain` from the scope of `owner` in file number `position`.
    fn resolve_chain(&self, position: usize, access: &Access) -> Option<Resolution> {
        let file = &self.files[position];
        let chain = &access.chain;
        let first = chain[0].as_str();

        let (mut cur, mut taken) = if file.lang.is_self_name(first) {
            let type_id = self.enclosing_type(&file.module, &access.owner)?;
            (self.cur_of(&type_id)?, 1)
        } else if Self::is_local(file, &access.owner, first) {
            return self.heuristic(chain, access.kind);
        } else if let Some(cur) = self.implicit_member(file, access, first) {
            (cur, 1)
        } else if let Some(cur) = self
            .top_level
            .get(&file.module)
            .and_then(|names| names.get(first))
            .and_then(|id| self.cur_of(id))
        {
            (cur, 1)
        } else if let Some(cur) = self.bindings[position]
            .get(first)
            .and_then(|binding| self.binding_cur(binding, 0))
        {
            (cur, 1)
        } else {
            self.global_head(file, chain)?
        };

        let mut path = Vec::new();
        while taken < chain.len() {
            if !cur.is_module && !cur.kind.is_type() {
                path.push(cur.clone());
            }
            match self.step(&cur, &chain[taken]) {
                Some(next) => {
                    cur = next;
                    taken += 1;
                }
                None => {
                    // `cur` stays the last place reached
                    if !cur.is_module && !cur.kind.is_type() {
                        path.pop();
                    }
                    break;
                }
            }
        }
        if cur.is_module {
            return None;
        }
        path.push(cur);
        let rest = chain.len() - taken;
        let last = path.last()?;
        if rest > 0 && !last.kind.is_data() {
            return None;
        }
        Some(Resolution {
            path,
            rest,
            heuristic: false,
        })
    }

    /// A bare name inside a method that is a member of the enclosing type (`helper()` for `this.helper()`).
    fn implicit_member(&self, file: &FileFacts, access: &Access, name: &str) -> Option<Cur> {
        if !file.lang.has_implicit_this() {
            return None;
        }
        let type_id = self.enclosing_type(&file.module, &access.owner)?;
        self.type_member(&type_id, name, 0)
    }

    /// A name defined at the top level of another file, with no import to say so: a function of a header,
    /// a class of the same package. Qualifiers that are no definition (`std::`, `ns::`) are skipped.
    fn global_head(&self, file: &FileFacts, chain: &[String]) -> Option<(Cur, usize)> {
        if !file.lang.has_global_scope() {
            return None;
        }
        let own = format!("{}::", file.module);
        for (position, segment) in chain.iter().enumerate().take(MAX_QUALIFIERS) {
            let Some(ids) = self.globals.get(segment) else {
                continue;
            };
            let candidates: Vec<&String> = match ids.as_slice() {
                [_] => ids.iter().collect(),
                _ => ids.iter().filter(|id| id.starts_with(&own)).collect(),
            };
            return match candidates.as_slice() {
                [only] => self.cur_of(only).map(|cur| (cur, position + 1)),
                _ => None,
            };
        }
        None
    }

    /// `obj.name` where the type of `obj` is unknown: a member name defined exactly once.
    fn heuristic(&self, chain: &[String], kind: AccessKind) -> Option<Resolution> {
        let name = chain.get(1)?;
        let rest = chain.len() - 2;
        let wanted = |id: &&String| {
            let found = self.kinds.get(*id).copied();
            match (rest, kind) {
                (0, AccessKind::Call) => found == Some(NodeKind::Method),
                (0, AccessKind::Read) => {
                    found.is_some_and(|k| k.is_data() || k == NodeKind::Method)
                }
                _ => found.is_some_and(NodeKind::is_data),
            }
        };
        let candidates: Vec<&String> = self
            .members_by_name
            .get(name)?
            .iter()
            .filter(wanted)
            .collect();
        let [only] = candidates.as_slice() else {
            return None;
        };
        let cur = self.cur_of(only)?;
        Some(Resolution {
            path: vec![cur],
            rest,
            heuristic: true,
        })
    }

    // ---- inheritance and declared types ---------------------------------------------------------

    fn resolve_type_chain(&self, position: usize, owner: &str, chain: &[String]) -> Option<String> {
        let access = Access {
            owner: owner.to_owned(),
            chain: chain.to_vec(),
            kind: AccessKind::Read,
            pos: Pos::default(),
        };
        let resolution = self.resolve_chain(position, &access)?;
        let last = resolution.path.last()?;
        (resolution.rest == 0 && last.kind.is_type()).then(|| last.id.clone())
    }

    fn resolve_inheritance(&mut self) {
        let mut bases: HashMap<String, Vec<String>> = HashMap::new();
        let mut field_types: HashMap<String, String> = HashMap::new();
        let files = self.files;
        for (position, file) in files.iter().enumerate() {
            for inherit in &file.inherits {
                if let Some(target) = self.resolve_type_chain(position, "", &inherit.target) {
                    bases
                        .entry(node_id(&file.module, &inherit.owner))
                        .or_default()
                        .push(target);
                }
            }
            for type_ref in &file.type_refs {
                if let Some(target) = self.resolve_type_chain(position, "", &type_ref.target) {
                    field_types
                        .entry(node_id(&file.module, &type_ref.owner))
                        .or_insert(target);
                }
            }
        }
        self.bases = bases;
        self.field_types = field_types;
    }

    // ---- graph output --------------------------------------------------------------------------

    fn add_nodes(&self, builder: &mut GraphBuilder) {
        for id in self.packages() {
            builder.add_node(Node {
                id: id.to_owned(),
                kind: NodeKind::Package,
                name: id.rsplit('.').next().unwrap_or(id).to_owned(),
                parent: self.module_parent(id),
                origin: Origin::Internal,
                loc: None,
                attrs: Default::default(),
            });
        }
        for file in self.files {
            let parent = self.module_parent(&file.module);
            builder.add_node(Node {
                id: file.module.clone(),
                kind: NodeKind::Module,
                name: file
                    .module
                    .rsplit('.')
                    .next()
                    .unwrap_or(&file.module)
                    .to_owned(),
                parent,
                origin: Origin::Internal,
                loc: Some(Loc {
                    file: file.file.clone(),
                    line: 1,
                    end_line: file.lines,
                }),
                attrs: [("lines".to_owned(), AttrValue::Number(file.lines))].into(),
            });
        }

        for file in self.files {
            for def in &file.defs {
                let id = node_id(&file.module, &def.path);
                let parent = self
                    .parents
                    .get(&id)
                    .cloned()
                    .unwrap_or_else(|| file.module.clone());
                builder.add_node(Node {
                    id,
                    kind: def.kind,
                    name: def.name.clone(),
                    parent: Some(parent),
                    origin: Origin::Internal,
                    loc: Some(Loc {
                        file: file.file.clone(),
                        line: def.line,
                        end_line: def.end_line,
                    }),
                    attrs: def.attrs.clone(),
                });
            }
        }

        // containment edges, once every node exists
        let mut contained: Vec<(String, String)> = Vec::new();
        for id in self.packages() {
            if let Some(parent) = self.module_parent(id) {
                contained.push((parent, id.to_owned()));
            }
        }
        for file in self.files {
            if let Some(parent) = self.module_parent(&file.module) {
                contained.push((parent, file.module.clone()));
            }
            for def in &file.defs {
                let id = node_id(&file.module, &def.path);
                let parent = self
                    .parents
                    .get(&id)
                    .cloned()
                    .unwrap_or_else(|| file.module.clone());
                contained.push((parent, id));
            }
        }
        for (parent, child) in contained {
            builder.add_edge(&parent, &child, EdgeKind::Contains, Confidence::Exact);
        }
    }

    /// Nearest module or folder that contains `module` by name (`pkg` for `pkg.mod`).
    fn module_parent(&self, module: &str) -> Option<String> {
        let (parent, _) = module.rsplit_once('.')?;
        Some(parent.to_owned())
    }

    /// Folders of the source tree: the prefixes of module ids that are not files themselves.
    fn packages(&self) -> Vec<&str> {
        let mut packages: Vec<&str> = self
            .prefixes
            .iter()
            .map(String::as_str)
            .filter(|id| !self.module_files.contains_key(id))
            .collect();
        packages.sort_unstable();
        packages
    }

    fn add_edges(&self, builder: &mut GraphBuilder, scip: Option<&ScipIndex>) {
        for (position, file) in self.files.iter().enumerate() {
            self.add_import_edges(builder, position, file);

            for inherit in &file.inherits {
                if let Some(target) = self.resolve_type_chain(position, "", &inherit.target) {
                    builder.add_edge(
                        &node_id(&file.module, &inherit.owner),
                        &target,
                        inherit.kind,
                        Confidence::Exact,
                    );
                }
            }
            for type_ref in &file.type_refs {
                if let Some(target) = self.resolve_type_chain(position, "", &type_ref.target) {
                    builder.add_edge(
                        &node_id(&file.module, &type_ref.owner),
                        &target,
                        EdgeKind::TypeOf,
                        Confidence::Exact,
                    );
                }
            }
            for access in &file.accesses {
                self.add_access_edges(builder, position, access, scip);
            }
        }
    }

    fn add_access_edges(
        &self,
        builder: &mut GraphBuilder,
        position: usize,
        access: &Access,
        scip: Option<&ScipIndex>,
    ) {
        let file = &self.files[position];
        let source = if access.owner.is_empty() {
            file.module.clone()
        } else {
            node_id(&file.module, &access.owner)
        };

        let resolution = match scip.map(|index| index.lookup(&file.file, access.pos)) {
            Some(ScipLookup::Definition {
                file: def_file,
                pos,
            }) => {
                match self
                    .def_at
                    .get(&(def_file.as_str(), pos.line, pos.col))
                    .and_then(|id| self.cur_of(id))
                {
                    Some(cur) => Some(Resolution {
                        path: vec![cur],
                        rest: 0,
                        heuristic: false,
                    }),
                    None => return,
                }
            }
            Some(ScipLookup::External) => return,
            _ => self.resolve_chain(position, access),
        };
        let Some(resolution) = resolution else { return };

        let confidence = if resolution.heuristic {
            Confidence::Heuristic
        } else {
            Confidence::Exact
        };
        let last = resolution.path.len() - 1;
        for (step, cur) in resolution.path.iter().enumerate() {
            let kind = if step < last {
                cur.kind.is_data().then_some(EdgeKind::Reads)
            } else {
                final_edge(file.lang, access, cur.kind, resolution.rest)
            };
            if let Some(kind) = kind {
                builder.add_edge(&source, &cur.id, kind, confidence);
            }
        }
    }

    fn add_import_edges(&self, builder: &mut GraphBuilder, position: usize, file: &FileFacts) {
        for import in &file.imports {
            let (module, _) = self.resolve_module(file, &import.module);
            match module {
                ModuleRef::Internal(id) => {
                    builder.add_edge(&file.module, &id, EdgeKind::Imports, Confidence::Exact);
                    for imported in &import.names {
                        let local = imported.alias.as_ref().unwrap_or(&imported.name);
                        let target = self.bindings[position]
                            .get(local)
                            .and_then(|b| self.binding_cur(b, 0));
                        if let Some(cur) = target {
                            builder.add_edge(
                                &file.module,
                                &cur.id,
                                EdgeKind::Imports,
                                Confidence::Exact,
                            );
                        }
                    }
                }
                ModuleRef::External(name) => {
                    let external = external_module_id(file.lang, &name);
                    add_external(builder, file.lang, &external, None);
                    builder.add_edge(
                        &file.module,
                        &external,
                        EdgeKind::Imports,
                        Confidence::Exact,
                    );
                    for imported in import.names.iter().filter(|imported| imported.name != "*") {
                        let symbol =
                            add_external(builder, file.lang, &external, Some(&imported.name));
                        builder.add_edge(
                            &file.module,
                            &symbol,
                            EdgeKind::Imports,
                            Confidence::Exact,
                        );
                    }
                }
                ModuleRef::Unresolved => {}
            }
        }
    }
}

/// The edge a use of a definition stands for, given what is done and what it is done to.
fn final_edge(lang: Lang, access: &Access, target: NodeKind, rest: usize) -> Option<EdgeKind> {
    if rest > 0 {
        // a place reached on the way to something unresolved: `self.items.append(x)`, `cfg.value = 1`
        let mutates = access.kind == AccessKind::Write
            || (access.kind == AccessKind::Call
                && rest == 1
                && access.chain.last().is_some_and(|m| lang.is_mutator(m)));
        return Some(if mutates {
            EdgeKind::Writes
        } else {
            EdgeKind::Reads
        });
    }
    match (access.kind, target) {
        (AccessKind::Call | AccessKind::Read, NodeKind::Function | NodeKind::Method) => {
            Some(EdgeKind::Calls)
        }
        (AccessKind::Call, kind) if kind.is_type() => Some(EdgeKind::Calls),
        (AccessKind::Call | AccessKind::Read, kind) if kind.is_data() => Some(EdgeKind::Reads),
        (AccessKind::Write, kind) if kind.is_data() => Some(EdgeKind::Writes),
        // SQL: a statement naming a table without a column reads or writes the whole table
        (AccessKind::Read, kind) if lang.resolution() == Family::Sql && kind.is_type() => {
            Some(EdgeKind::Reads)
        }
        (AccessKind::Write, kind) if lang.resolution() == Family::Sql && kind.is_type() => {
            Some(EdgeKind::Writes)
        }
        _ => None,
    }
}

/// Name a whole-module import binds when no alias is given.
fn default_local_name(lang: Lang, raw: &str) -> Option<String> {
    match lang.resolution() {
        Family::Python => raw
            .split('.')
            .next()
            .filter(|first| !first.is_empty())
            .map(str::to_owned),
        Family::Rust => raw.rsplit("::").next().map(str::to_owned),
        _ => None,
    }
}

/// Ids of external modules use dots between Rust/Python segments and keep npm paths as written.
fn external_module_id(lang: Lang, name: &str) -> String {
    if lang.resolution() == Family::Java {
        // the package: `java.util.Map.Entry` is in `java.util`
        let package: Vec<&str> = name
            .split('.')
            .take_while(|part| !starts_upper(part))
            .collect();
        if !package.is_empty() {
            return package.join(".");
        }
    }
    name.replace("::", ".")
}

fn starts_upper(segment: &str) -> bool {
    segment.chars().next().is_some_and(char::is_uppercase)
}

/// Registers an external module (`symbol` = None) or one of its symbols; returns the node id.
/// Both say which library they come from and whether it is a standard one.
fn add_external(
    builder: &mut GraphBuilder,
    lang: Lang,
    module: &str,
    symbol: Option<&str>,
) -> String {
    let library = library_of(lang, module);
    let attrs: BTreeMap<String, AttrValue> = [
        ("library".to_owned(), AttrValue::Text(library.name)),
        (
            "libraryKind".to_owned(),
            AttrValue::Text(
                if library.standard {
                    "standard"
                } else {
                    "third-party"
                }
                .to_owned(),
            ),
        ),
    ]
    .into();
    if !builder.has_node(module) {
        builder.add_node(Node {
            id: module.to_owned(),
            kind: NodeKind::Module,
            name: module.to_owned(),
            parent: None,
            origin: Origin::External,
            loc: None,
            attrs: attrs.clone(),
        });
    }
    let Some(symbol) = symbol else {
        return module.to_owned();
    };
    let id = format!("{module}::{symbol}");
    if !builder.has_node(&id) {
        builder.add_node(Node {
            id: id.clone(),
            kind: NodeKind::Symbol,
            name: symbol.to_owned(),
            parent: Some(module.to_owned()),
            origin: Origin::External,
            loc: None,
            attrs,
        });
    }
    id
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::facts::{Def, ImportedName, Inherit, TypeRef};
    use crate::graph::{CodeGraph, Generator};

    fn meta() -> Meta {
        Meta {
            name: "t".into(),
            languages: vec![],
            root: ".".into(),
            generator: Generator {
                name: "code-parser".into(),
                version: "0".into(),
            },
            generated_at: String::new(),
            revision: None,
            format: 0,
        }
    }

    fn def(path: &str, kind: NodeKind, parent: Option<&str>, line: u32) -> Def {
        Def {
            path: path.to_owned(),
            kind,
            name: path.rsplit('/').next().unwrap().to_owned(),
            parent: parent.map(str::to_owned),
            line,
            end_line: line,
            name_pos: Pos { line, col: 0 },
            attrs: BTreeMap::new(),
        }
    }

    fn access(owner: &str, chain: &[&str], kind: AccessKind) -> Access {
        Access {
            owner: owner.to_owned(),
            chain: chain.iter().map(|s| (*s).to_owned()).collect(),
            kind,
            pos: Pos::default(),
        }
    }

    fn python(file: &str, module: &str) -> FileFacts {
        FileFacts::new(file.to_owned(), module.to_owned(), Lang::Python, 10)
    }

    fn edge(
        graph: &CodeGraph,
        source: &str,
        target: &str,
        kind: EdgeKind,
    ) -> Option<crate::graph::Edge> {
        graph
            .edges
            .iter()
            .find(|e| e.source == source && e.target == target && e.kind == kind)
            .cloned()
    }

    fn project() -> Vec<FileFacts> {
        let mut model = python("pkg/model.py", "pkg.model");
        model.defs = vec![
            def("Counter", NodeKind::Class, None, 1),
            def("Counter/value", NodeKind::Field, Some("Counter"), 2),
            def("Counter/history", NodeKind::Field, Some("Counter"), 3),
            def("Counter/bump", NodeKind::Method, Some("Counter"), 4),
            def("Counter/reset", NodeKind::Method, Some("Counter"), 8),
        ];
        model.accesses = vec![
            access("Counter/bump", &["self", "value"], AccessKind::Write),
            access(
                "Counter/bump",
                &["self", "history", "append"],
                AccessKind::Call,
            ),
            access("Counter/reset", &["self", "value"], AccessKind::Read),
            access("Counter/reset", &["self", "bump"], AccessKind::Call),
        ];

        let mut app = python("pkg/app.py", "pkg.app");
        app.imports = vec![Import {
            module: "pkg.model".into(),
            names: vec![ImportedName {
                name: "Counter".into(),
                alias: None,
            }],
            alias: None,
        }];
        app.defs = vec![
            def("main", NodeKind::Function, None, 1),
            def("Sub", NodeKind::Class, None, 5),
        ];
        app.inherits = vec![Inherit {
            owner: "Sub".into(),
            target: vec!["Counter".into()],
            kind: EdgeKind::Extends,
        }];
        app.locals
            .insert("main".into(), ["counter".to_owned()].into());
        app.accesses = vec![
            access("main", &["Counter"], AccessKind::Call),
            access("main", &["counter", "value"], AccessKind::Read),
            access("main", &["counter", "bump"], AccessKind::Call),
        ];
        vec![model, app]
    }

    #[test]
    fn resolves_self_members_and_mutating_calls() {
        let graph = build_graph(&project(), None, meta());

        let write = edge(
            &graph,
            "pkg.model::Counter/bump",
            "pkg.model::Counter/value",
            EdgeKind::Writes,
        );
        assert!(write.is_some_and(|e| e.confidence == Confidence::Exact));
        assert!(
            edge(
                &graph,
                "pkg.model::Counter/bump",
                "pkg.model::Counter/history",
                EdgeKind::Writes
            )
            .is_some()
        );
        assert!(
            edge(
                &graph,
                "pkg.model::Counter/reset",
                "pkg.model::Counter/value",
                EdgeKind::Reads
            )
            .is_some()
        );
        assert!(
            edge(
                &graph,
                "pkg.model::Counter/reset",
                "pkg.model::Counter/bump",
                EdgeKind::Calls
            )
            .is_some()
        );
    }

    #[test]
    fn resolves_imports_and_instantiation() {
        let graph = build_graph(&project(), None, meta());

        assert!(
            edge(
                &graph,
                "pkg.app::main",
                "pkg.model::Counter",
                EdgeKind::Calls
            )
            .is_some()
        );
        assert!(edge(&graph, "pkg.app", "pkg.model", EdgeKind::Imports).is_some());
        assert!(edge(&graph, "pkg.app", "pkg.model::Counter", EdgeKind::Imports).is_some());
        assert!(
            edge(
                &graph,
                "pkg.app::Sub",
                "pkg.model::Counter",
                EdgeKind::Extends
            )
            .is_some()
        );
    }

    #[test]
    fn matches_unknown_receivers_by_unique_member_name() {
        let graph = build_graph(&project(), None, meta());

        let read = edge(
            &graph,
            "pkg.app::main",
            "pkg.model::Counter/value",
            EdgeKind::Reads,
        );
        assert!(read.is_some_and(|e| e.confidence == Confidence::Heuristic));
        assert!(
            edge(
                &graph,
                "pkg.app::main",
                "pkg.model::Counter/bump",
                EdgeKind::Calls
            )
            .is_some()
        );
    }

    #[test]
    fn leaves_external_imports_as_external_nodes() {
        let mut file = python("pkg/app.py", "pkg.app");
        file.imports = vec![Import {
            module: "numpy".into(),
            names: vec![ImportedName {
                name: "array".into(),
                alias: None,
            }],
            alias: None,
        }];

        let graph = build_graph(&[file], None, meta());

        let numpy = graph
            .nodes
            .iter()
            .find(|n| n.id == "numpy")
            .expect("external module");
        assert_eq!(numpy.origin, Origin::External);
        assert_eq!(
            numpy.attrs.get("library"),
            Some(&AttrValue::Text("numpy".into()))
        );
        assert_eq!(
            numpy.attrs.get("libraryKind"),
            Some(&AttrValue::Text("third-party".into()))
        );
        assert!(edge(&graph, "pkg.app", "numpy::array", EdgeKind::Imports).is_some());
    }

    #[test]
    fn follows_declared_field_types() {
        let mut engine = python("engine.py", "engine");
        engine.defs = vec![
            def("Engine", NodeKind::Class, None, 1),
            def("Engine/start", NodeKind::Method, Some("Engine"), 2),
            def("Car", NodeKind::Class, None, 5),
            def("Car/engine", NodeKind::Field, Some("Car"), 6),
            def("Car/drive", NodeKind::Method, Some("Car"), 7),
        ];
        engine.type_refs = vec![TypeRef {
            owner: "Car/engine".into(),
            target: vec!["Engine".into()],
        }];
        engine.accesses = vec![access(
            "Car/drive",
            &["self", "engine", "start"],
            AccessKind::Call,
        )];

        let graph = build_graph(&[engine], None, meta());

        assert!(
            edge(
                &graph,
                "engine::Car/drive",
                "engine::Car/engine",
                EdgeKind::Reads
            )
            .is_some()
        );
        assert!(
            edge(
                &graph,
                "engine::Car/drive",
                "engine::Engine/start",
                EdgeKind::Calls
            )
            .is_some()
        );
        assert!(
            edge(
                &graph,
                "engine::Car/engine",
                "engine::Engine",
                EdgeKind::TypeOf
            )
            .is_some()
        );
    }

    #[test]
    fn resolves_relative_python_imports() {
        let mut init = python("pkg/__init__.py", "pkg");
        init.is_package = true;
        let mut a = python("pkg/a.py", "pkg.a");
        a.defs = vec![def("helper", NodeKind::Function, None, 1)];
        let mut b = python("pkg/b.py", "pkg.b");
        b.imports = vec![Import {
            module: ".a".into(),
            names: vec![ImportedName {
                name: "helper".into(),
                alias: None,
            }],
            alias: None,
        }];
        b.defs = vec![def("run", NodeKind::Function, None, 1)];
        b.accesses = vec![access("run", &["helper"], AccessKind::Call)];

        let graph = build_graph(&[init, a, b], None, meta());

        assert!(edge(&graph, "pkg.b::run", "pkg.a::helper", EdgeKind::Calls).is_some());
        assert!(edge(&graph, "pkg", "pkg.a", EdgeKind::Contains).is_some());
    }

    #[test]
    fn resolves_typescript_relative_imports() {
        let mut util = FileFacts::new("src/util.ts".into(), "src.util".into(), Lang::TypeScript, 5);
        util.defs = vec![def("helper", NodeKind::Function, None, 1)];
        let mut app = FileFacts::new(
            "src/app/main.ts".into(),
            "src.app.main".into(),
            Lang::TypeScript,
            5,
        );
        app.imports = vec![Import {
            module: "../util".into(),
            names: vec![ImportedName {
                name: "helper".into(),
                alias: None,
            }],
            alias: None,
        }];
        app.defs = vec![def("run", NodeKind::Function, None, 1)];
        app.accesses = vec![access("run", &["helper"], AccessKind::Call)];

        let graph = build_graph(&[util, app], None, meta());

        assert!(
            edge(
                &graph,
                "src.app.main::run",
                "src.util::helper",
                EdgeKind::Calls
            )
            .is_some()
        );
    }

    #[test]
    fn resolves_rust_crate_paths() {
        let mut graph_file = FileFacts::new("src/graph.rs".into(), "graph".into(), Lang::Rust, 5);
        graph_file.defs = vec![
            def("Node", NodeKind::Class, None, 1),
            def("Node/new", NodeKind::Method, Some("Node"), 2),
        ];
        let mut main = FileFacts::new("src/main.rs".into(), "crate".into(), Lang::Rust, 5);
        main.imports = vec![Import {
            module: "crate::graph".into(),
            names: vec![ImportedName {
                name: "Node".into(),
                alias: None,
            }],
            alias: None,
        }];
        main.defs = vec![def("run", NodeKind::Function, None, 1)];
        main.accesses = vec![access("run", &["Node", "new"], AccessKind::Call)];

        let graph = build_graph(&[graph_file, main], None, meta());

        assert!(edge(&graph, "crate::run", "graph::Node/new", EdgeKind::Calls).is_some());
        assert!(edge(&graph, "crate", "graph", EdgeKind::Imports).is_some());
    }

    #[test]
    fn attaches_impl_blocks_of_types_declared_in_other_files() {
        let mut types = FileFacts::new("src/types.rs".into(), "types".into(), Lang::Rust, 5);
        types.defs = vec![
            def("Foo", NodeKind::Class, None, 1),
            def("Foo/value", NodeKind::Field, Some("Foo"), 2),
        ];
        let mut behaviour =
            FileFacts::new("src/behaviour.rs".into(), "behaviour".into(), Lang::Rust, 5);
        behaviour.defs = vec![def("Foo/get", NodeKind::Method, Some("Foo"), 1)];
        behaviour.accesses = vec![access("Foo/get", &["self", "value"], AccessKind::Read)];

        let graph = build_graph(&[types, behaviour], None, meta());

        assert!(
            edge(
                &graph,
                "behaviour::Foo/get",
                "types::Foo/value",
                EdgeKind::Reads
            )
            .is_some()
        );
        assert!(
            edge(
                &graph,
                "types::Foo",
                "behaviour::Foo/get",
                EdgeKind::Contains
            )
            .is_some()
        );
    }
}
