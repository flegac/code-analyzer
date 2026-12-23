//! Finding the module an import path designates, language by language.

use super::*;

impl<'a> Index<'a> {
    pub(super) fn unique_suffix(&self, dotted: &str) -> Option<String> {
        match self.suffixes.get(dotted).map(Vec::as_slice) {
            Some([only]) => Some(only.clone()),
            _ => None,
        }
    }

    /// The module `name` designates when imported by a script: the closest folder holding it wins, from the
    /// folder of the importing file up to the root.
    fn nearest_module(&self, file: &FileFacts, name: &str) -> Option<String> {
        let mut folder: Vec<&str> = file.module.split('.').collect();
        if !file.is_package {
            folder.pop();
        }
        loop {
            let candidate = if folder.is_empty() {
                name.to_owned()
            } else {
                format!("{}.{name}", folder.join("."))
            };
            if self.module_exists(&candidate) {
                return Some(candidate);
            }
            folder.pop()?;
        }
    }

    pub(super) fn resolve_python(&self, file: &FileFacts, raw: &str) -> ModuleRef {
        let level = raw.chars().take_while(|&c| c == '.').count();
        let name = &raw[level..];
        if level == 0 {
            if let Some(id) = self.nearest_module(file, name) {
                return ModuleRef::Internal(id);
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

    pub(super) fn resolve_typescript(&self, file: &FileFacts, raw: &str) -> ModuleRef {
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
    pub(super) fn resolve_java(&self, raw: &str) -> ModuleRef {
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
    pub(super) fn resolve_include(&self, file: &FileFacts, raw: &str) -> ModuleRef {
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
        let paths: Vec<String> = if has_extension || file.lang.family() != Lang::Slang {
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

    pub(super) fn resolve_rust(&self, file: &FileFacts, raw: &str) -> (ModuleRef, Vec<String>) {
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
}
