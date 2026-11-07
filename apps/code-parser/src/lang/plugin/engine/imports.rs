//! Import statements, flattened into the imports of the file.

use super::*;

impl Run<'_, '_, '_> {
    /// Expands an import tree into one import per leaf.
    pub(super) fn flatten_imports(
        &self,
        node: Node<'_>,
        prefix: &mut Vec<String>,
        out: &mut Vec<Import>,
    ) {
        let tree = &self.syntax.imports;
        let kind = node.kind();
        if let Some(rule) = tree.aliased.iter().find(|rule| rule.kind == kind) {
            let alias = node
                .child_by_field_name(&rule.alias)
                .map(|alias| self.cx.text(alias).to_owned());
            if let Some(path) = node
                .child_by_field_name(&rule.path)
                .and_then(|path| self.segments(path))
            {
                out.push(self.import_leaf(prefix, &path, alias));
            }
        } else if tree.wildcard.iter().any(|wildcard| wildcard == kind) {
            if let Some(path) = node.named_child(0).and_then(|path| self.segments(path)) {
                let module = prefix
                    .iter()
                    .chain(path.iter())
                    .cloned()
                    .collect::<Vec<_>>();
                out.push(Import {
                    module: module.join(&tree.separator),
                    names: vec![ImportedName {
                        name: "*".to_owned(),
                        alias: None,
                    }],
                    alias: None,
                });
            }
        } else if let Some(rule) = tree.scoped.iter().find(|rule| rule.kind == kind) {
            let base = node
                .child_by_field_name(&rule.path)
                .and_then(|path| self.segments(path))
                .unwrap_or_default();
            let depth = prefix.len();
            prefix.extend(base);
            if let Some(list) = node.child_by_field_name(&rule.list) {
                self.flatten_imports(list, prefix, out);
            }
            prefix.truncate(depth);
        } else if tree.list.iter().any(|list| list == kind) {
            for index in 0..node.named_child_count() {
                if let Some(child) = node.named_child(index) {
                    self.flatten_imports(child, prefix, out);
                }
            }
        } else if let Some(path) = self.segments(node) {
            out.push(self.import_leaf(prefix, &path, None));
        }
    }

    /// One imported item (`prefix::path`), or a whole module when the path ends with the plugin's `own` name.
    pub(super) fn import_leaf(
        &self,
        prefix: &[String],
        path: &[String],
        alias: Option<String>,
    ) -> Import {
        let tree = &self.syntax.imports;
        let mut full: Vec<String> = prefix.iter().chain(path.iter()).cloned().collect();
        let join = |segments: &[String]| segments.join(&tree.separator);
        if full.len() > 1 && !tree.own.is_empty() && full.last() == Some(&tree.own) {
            full.pop();
            return Import {
                module: join(&full),
                names: Vec::new(),
                alias,
            };
        }
        match full.pop() {
            Some(name) if !full.is_empty() => Import {
                module: join(&full),
                names: vec![ImportedName { name, alias }],
                alias: None,
            },
            Some(name) => Import {
                module: name,
                names: Vec::new(),
                alias,
            },
            None => Import {
                module: String::new(),
                names: Vec::new(),
                alias,
            },
        }
    }

    pub(super) fn import(&mut self, hit: &Hit<'_>, node: Node<'_>) {
        let separator = self
            .property(hit, "import.separator")
            .unwrap_or(".")
            .to_owned();
        let Some(module_node) = hit.first(|cap| matches!(cap, Cap::ImportModule)) else {
            return;
        };
        let mut module = self.module_segments(module_node);
        if module.is_empty() {
            return;
        }
        let mut names: Vec<ImportedName> = Vec::new();
        let mut alias = None;
        let mut captured: Vec<(Cap, Node<'_>)> = hit
            .caps
            .iter()
            .filter(|(cap, _)| {
                matches!(
                    cap,
                    Cap::ImportName | Cap::ImportAlias | Cap::ImportWildcard | Cap::ImportDefault
                )
            })
            .copied()
            .collect();
        captured.sort_by_key(|(_, node)| node.start_byte());
        for (cap, part) in captured {
            let text = self.cx.text(part).to_owned();
            match cap {
                Cap::ImportName => names.push(ImportedName {
                    name: text,
                    alias: None,
                }),
                Cap::ImportDefault => names.push(ImportedName {
                    name: "default".to_owned(),
                    alias: Some(text),
                }),
                Cap::ImportWildcard => names.push(ImportedName {
                    name: "*".to_owned(),
                    alias: None,
                }),
                Cap::ImportAlias => match names.last_mut() {
                    Some(last) if last.alias.is_none() => last.alias = Some(text),
                    _ => alias = Some(text),
                },
                _ => {}
            }
        }
        if names.is_empty() && self.property(hit, "import.name_from_module").is_some() {
            names.push(ImportedName {
                name: module[module.len() - 1].clone(),
                alias: None,
            });
        }
        if self.property(hit, "import.member_of_module").is_some() && module.len() > 1 {
            let member = module.pop().unwrap_or_default();
            names.push(ImportedName {
                name: member,
                alias: None,
            });
        }
        self.consume(node);
        let module = module.join(&separator);
        let group = self.property(hit, "import.group").unwrap_or("").to_owned();
        let key = (
            node.start_byte(),
            node.end_byte(),
            format!("{group}\0{module}"),
        );
        if let Some(&index) = self.imports.get(&key) {
            self.cx.facts.merge_import(index, names, alias);
            return;
        }
        self.imports.insert(key, self.cx.facts.imports.len());
        self.cx.import(Import {
            module,
            names,
            alias,
        });
    }

    /// The segments of a module as written: a dotted path, or a string literal without its quotes.
    pub(super) fn module_segments(&self, node: Node<'_>) -> Vec<String> {
        if let Some(path) = self.segments(node) {
            return path;
        }
        let text = self.cx.text(node);
        let text = text.trim_matches(|c| c == '"' || c == '\'' || c == '`' || c == '<' || c == '>');
        if text.is_empty() {
            Vec::new()
        } else {
            vec![text.to_owned()]
        }
    }
}
