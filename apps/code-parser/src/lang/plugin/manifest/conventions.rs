//! How a language names modules and resolves imports.

use super::*;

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

pub(super) fn dot() -> String {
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
