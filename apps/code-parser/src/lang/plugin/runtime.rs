//! Per-thread parsers of plugin grammars. A WebAssembly grammar lives in a store owned by one parser, so each thread
//! loads its own copy the first time it parses a language, and drops it once the plugin is replaced or removed.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::{OnceLock, Weak};

use tree_sitter::wasmtime::Engine;
use tree_sitter::{Parser, Query, WasmStore};

use super::Plugin;
use super::engine::Program;

pub(super) struct Runtime {
    pub parser: Parser,
    pub query: Query,
    pub program: Program,
    alive: Weak<()>,
}

thread_local! {
    static RUNTIMES: RefCell<HashMap<(u64, usize), Runtime>> = RefCell::new(HashMap::new());
}

fn engine() -> &'static Engine {
    static ENGINE: OnceLock<Engine> = OnceLock::new();
    ENGINE.get_or_init(Engine::default)
}

impl Runtime {
    fn create(plugin: &Plugin, variant: usize) -> Result<Self, String> {
        let grammar = &plugin.grammars[variant];
        let mut store = WasmStore::new(engine()).map_err(|error| error.to_string())?;
        let language = store
            .load_language(&grammar.name, &grammar.wasm)
            .map_err(|error| error.to_string())?;
        let mut parser = Parser::new();
        parser
            .set_wasm_store(store)
            .map_err(|error| error.to_string())?;
        parser
            .set_language(&language)
            .map_err(|error| error.to_string())?;
        let query = Query::new(&language, &plugin.queries)
            .map_err(|error| format!("queries, line {}: {}", error.row + 1, error.message))?;
        let program = Program::new(&query)?;
        Ok(Self {
            parser,
            query,
            program,
            alive: plugin.weak_token(),
        })
    }
}

pub(super) fn with<R>(
    plugin: &Plugin,
    variant: usize,
    f: impl FnOnce(&mut Runtime) -> R,
) -> Result<R, String> {
    RUNTIMES.with(|cell| {
        let mut runtimes = cell.borrow_mut();
        runtimes.retain(|_, runtime| runtime.alive.strong_count() > 0);
        let key = (plugin.uid, variant);
        let runtime = match runtimes.entry(key) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(entry) => {
                entry.insert(Runtime::create(plugin, variant)?)
            }
        };
        Ok(f(runtime))
    })
}
