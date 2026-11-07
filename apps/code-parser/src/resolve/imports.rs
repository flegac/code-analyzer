//! How the imports of a file bind local names.

use super::*;

impl<'a> Index<'a> {
    pub(super) fn bind_imports(&mut self) {
        let files = self.files;
        for (position, file) in files.iter().enumerate() {
            let mut bindings = HashMap::new();
            for import in &file.imports {
                self.bind_import(file, import, &mut bindings);
            }
            self.bindings[position] = bindings;
        }
    }

    pub(super) fn bind_import(
        &self,
        file: &FileFacts,
        import: &Import,
        out: &mut HashMap<String, Binding>,
    ) {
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
    pub(super) fn binding_module(
        &self,
        file: &FileFacts,
        raw: &str,
        resolved: &str,
        aliased: bool,
    ) -> String {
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
    pub(super) fn resolve_module(&self, file: &FileFacts, raw: &str) -> (ModuleRef, Vec<String>) {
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
