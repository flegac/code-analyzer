//! Turning the resolved index into the nodes and edges of the graph.

use super::*;

impl<'a> Index<'a> {
    pub(super) fn resolve_inheritance(&mut self) {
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

    pub(super) fn add_nodes(&self, builder: &mut GraphBuilder) {
        let test_packages = self.test_packages();
        for id in self.packages() {
            builder.add_node(Node {
                id: id.to_owned(),
                kind: NodeKind::Package,
                name: id.rsplit('.').next().unwrap_or(id).to_owned(),
                parent: self.module_parent(id),
                origin: Origin::Internal,
                loc: None,
                attrs: if test_packages.contains(id) {
                    [(TEST_ATTR.to_owned(), AttrValue::Bool(true))].into()
                } else {
                    Default::default()
                },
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
                attrs: module_attrs(file),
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
    pub(super) fn module_parent(&self, module: &str) -> Option<String> {
        let (parent, _) = module.rsplit_once('.')?;
        Some(parent.to_owned())
    }

    /// Folders that hold test files only.
    fn test_packages(&self) -> HashSet<&str> {
        let mut tests: HashSet<&str> = HashSet::new();
        let mut others: HashSet<&str> = HashSet::new();
        for file in self.files {
            let side = if file.is_test {
                &mut tests
            } else {
                &mut others
            };
            let mut folder = self.module_parent(&file.module);
            while let Some(id) = folder {
                let Some(known) = self.prefixes.get(id.as_str()) else {
                    break;
                };
                side.insert(known.as_str());
                folder = self.module_parent(known);
            }
        }
        tests.retain(|id| !others.contains(id));
        tests
    }

    /// Folders of the source tree: the prefixes of module ids that are not files themselves.
    pub(super) fn packages(&self) -> Vec<&str> {
        let mut packages: Vec<&str> = self
            .prefixes
            .iter()
            .map(String::as_str)
            .filter(|id| !self.module_files.contains_key(id))
            .collect();
        packages.sort_unstable();
        packages
    }

    pub(super) fn add_edges(&self, builder: &mut GraphBuilder, scip: Option<&ScipIndex>) {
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

    pub(super) fn add_access_edges(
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

    /// Whether the file does anything with a name it imported, or only passes it on (`pub use` of a `mod.rs`).
    fn uses_name(&self, file: &FileFacts, local: &str) -> bool {
        let starts = |path: &[String]| path.first().is_some_and(|first| first == local);
        file.accesses.iter().any(|access| starts(&access.chain))
            || file
                .type_refs
                .iter()
                .any(|type_ref| starts(&type_ref.target))
            || file.inherits.iter().any(|inherit| starts(&inherit.target))
    }

    pub(super) fn add_import_edges(
        &self,
        builder: &mut GraphBuilder,
        position: usize,
        file: &FileFacts,
    ) {
        for import in &file.imports {
            let (module, _) = self.resolve_module(file, &import.module);
            match module {
                ModuleRef::Internal(id) => {
                    let named: Vec<_> = import
                        .names
                        .iter()
                        .filter(|imported| imported.name != "*")
                        .collect();
                    let targets: Vec<(&str, String)> = named
                        .iter()
                        .filter_map(|imported| {
                            let local = imported.alias.as_deref().unwrap_or(&imported.name);
                            let cur = self.bindings[position]
                                .get(local)
                                .and_then(|binding| self.binding_cur(binding, 0))?;
                            Some((local, cur.id))
                        })
                        .collect();
                    // what is imported by name through a module that only hands it on is used where it is defined
                    let handed_on = |target: &str| {
                        target
                            .split_once("::")
                            .is_some_and(|(owner, _)| owner != id)
                    };
                    if named.is_empty()
                        || targets.len() < named.len()
                        || !targets.iter().all(|(_, target)| handed_on(target))
                    {
                        builder.add_edge(&file.module, &id, EdgeKind::Imports, Confidence::Exact);
                    }
                    for (local, target) in targets {
                        if !is_facade(file) || self.uses_name(file, local) {
                            builder.add_edge(
                                &file.module,
                                &target,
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

/// A file that only gathers what other files define (`mod.rs`, `__init__.py`, `index.ts`): what it imports and never uses it hands on.
fn is_facade(file: &FileFacts) -> bool {
    file.is_package || file.file.rsplit('/').next() == Some("mod.rs")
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

/// The attributes of the node of a file.
fn module_attrs(file: &FileFacts) -> BTreeMap<String, AttrValue> {
    let mut attrs: BTreeMap<String, AttrValue> =
        [("lines".to_owned(), AttrValue::Number(file.lines))].into();
    if file.is_test {
        attrs.insert(TEST_ATTR.to_owned(), AttrValue::Bool(true));
    }
    attrs
}
