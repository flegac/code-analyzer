//! Following a chain of names to the definition it designates.

use super::*;

impl<'a> Index<'a> {
    pub(super) fn cur_of(&self, id: &str) -> Option<Cur> {
        self.kinds.get(id).map(|&kind| Cur {
            id: id.to_owned(),
            kind,
            is_module: false,
        })
    }

    pub(super) fn binding_cur(&self, binding: &Binding, hops: usize) -> Option<Cur> {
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
    pub(super) fn module_member(&self, module: &str, name: &str, hops: usize) -> Option<Cur> {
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
    pub(super) fn type_member(&self, type_id: &str, name: &str, depth: usize) -> Option<Cur> {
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

    pub(super) fn step(&self, cur: &Cur, name: &str) -> Option<Cur> {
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

    pub(super) fn enclosing_type(&self, module: &str, owner: &str) -> Option<String> {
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
    pub(super) fn is_local(file: &FileFacts, owner: &str, name: &str) -> bool {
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
    pub(super) fn resolve_chain(&self, position: usize, access: &Access) -> Option<Resolution> {
        let file = &self.files[position];
        let chain = &access.chain;
        let first = chain[0].as_str();

        let (mut cur, mut taken) = if file.lang.is_self_name(first) {
            let type_id = self.enclosing_type(&file.module, &access.owner)?;
            (self.cur_of(&type_id)?, 1)
        } else if Self::is_local(file, &access.owner, first) {
            return self.heuristic(file.lang, chain, access.kind);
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
        } else if let Some(head) = self.rust_path_head(file, chain) {
            head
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
    pub(super) fn implicit_member(
        &self,
        file: &FileFacts,
        access: &Access,
        name: &str,
    ) -> Option<Cur> {
        if !file.lang.has_implicit_this() {
            return None;
        }
        let type_id = self.enclosing_type(&file.module, &access.owner)?;
        self.type_member(&type_id, name, 0)
    }

    /// A Rust path written in full (`crate::shapes::area`, `super::util::double`, `shapes::Square`): the module it
    /// leads to, and how many of its segments that took.
    pub(super) fn rust_path_head(
        &self,
        file: &FileFacts,
        chain: &[String],
    ) -> Option<(Cur, usize)> {
        if file.lang.resolution() != Family::Rust || chain.len() < 2 {
            return None;
        }
        let (module, leftover) = self.resolve_rust(file, &chain.join("::"));
        let ModuleRef::Internal(id) = module else {
            return None;
        };
        let taken = chain.len() - leftover.len();
        (taken > 0).then(|| (Cur::module(&id), taken))
    }

    /// A name defined at the top level of another file, with no import to say so: a function of a header,
    /// a class of the same package. Qualifiers that are no definition (`std::`, `ns::`) are skipped.
    pub(super) fn global_head(&self, file: &FileFacts, chain: &[String]) -> Option<(Cur, usize)> {
        if !file.lang.has_global_scope() {
            return None;
        }
        let own = format!("{}::", file.module);
        for (position, segment) in chain.iter().enumerate().take(MAX_QUALIFIERS) {
            let Some(ids) = self.globals.get(segment) else {
                continue;
            };
            let ids: Vec<&String> = ids
                .iter()
                .filter(|id| self.langs.get(*id) == Some(&file.lang))
                .collect();
            let candidates: Vec<&String> = match ids.as_slice() {
                [_] => ids.clone(),
                _ => ids
                    .iter()
                    .copied()
                    .filter(|id| id.starts_with(&own))
                    .collect(),
            };
            return match candidates.as_slice() {
                [only] => self.cur_of(only).map(|cur| (cur, position + 1)),
                _ => None,
            };
        }
        None
    }

    /// `obj.name` where the type of `obj` is unknown: a member name defined exactly once.
    pub(super) fn heuristic(
        &self,
        lang: Lang,
        chain: &[String],
        kind: AccessKind,
    ) -> Option<Resolution> {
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
            .filter(|id| self.langs.get(*id) == Some(&lang))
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

    pub(super) fn resolve_type_chain(
        &self,
        position: usize,
        owner: &str,
        chain: &[String],
    ) -> Option<String> {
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
}
