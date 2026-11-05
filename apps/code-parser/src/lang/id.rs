//! The identity of a language, apart from what is known about it: the facts name the language of a file without
//! depending on the code that reads it.

/// A language, as a position in the registry of plugins. The default languages keep the first positions.
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Lang(pub(crate) u16);

#[allow(non_upper_case_globals)]
impl Lang {
    pub const Python: Lang = Lang(0);
    pub const TypeScript: Lang = Lang(1);
    pub const Rust: Lang = Lang(2);
    pub const Java: Lang = Lang(3);
    /// C and C++ (headers included).
    pub const Cpp: Lang = Lang(4);
    pub const Glsl: Lang = Lang(5);
    pub const Slang: Lang = Lang(6);
    /// SQL scripts: tables, columns, views and stored routines.
    pub const Sql: Lang = Lang(7);
}
