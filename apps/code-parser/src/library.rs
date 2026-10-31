//! Which library an external module belongs to, and whether it is part of the language's standard library.
//!
//! The parser marks every node outside the parsed tree as external; this tells libraries from one
//! another (`numpy`, `@angular/core`, `serde`) and the standard ones (`os`, `node:fs`, `std`) from the rest.

use crate::lang::Lang;

/// The library an external module comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Library {
    pub name: String,
    /// Shipped with the language itself: `os`, `fs`, `std`.
    pub standard: bool,
}

/// The library of an external module id (`numpy.linalg`, `@angular/core/http`, `std.collections`).
pub fn library_of(lang: Lang, module: &str) -> Library {
    match lang {
        Lang::Python => {
            let name = first_segment(module, '.');
            let standard = PYTHON_STANDARD.contains(&name);
            Library {
                name: name.to_owned(),
                standard,
            }
        }
        Lang::TypeScript => {
            let (stripped, prefixed) = match module.strip_prefix("node:") {
                Some(rest) => (rest, true),
                None => (module, false),
            };
            let name = if stripped.starts_with('@') {
                stripped
                    .splitn(3, '/')
                    .take(2)
                    .collect::<Vec<_>>()
                    .join("/")
            } else {
                first_segment(stripped, '/').to_owned()
            };
            let standard = prefixed || NODE_BUILTINS.contains(&name.as_str());
            Library { name, standard }
        }
        Lang::Rust => {
            let name = first_segment(module, '.');
            let standard = RUST_STANDARD.contains(&name);
            Library {
                name: name.to_owned(),
                standard,
            }
        }
    }
}

fn first_segment(module: &str, separator: char) -> &str {
    module.split(separator).next().unwrap_or(module)
}

const RUST_STANDARD: [&str; 5] = ["std", "core", "alloc", "proc_macro", "test"];

const PYTHON_STANDARD: [&str; 192] = [
    "abc",
    "antigravity",
    "argparse",
    "array",
    "ast",
    "asyncio",
    "atexit",
    "base64",
    "bdb",
    "binascii",
    "bisect",
    "builtins",
    "bz2",
    "cProfile",
    "calendar",
    "cmath",
    "cmd",
    "code",
    "codecs",
    "codeop",
    "collections",
    "colorsys",
    "compileall",
    "concurrent",
    "configparser",
    "contextlib",
    "contextvars",
    "copy",
    "copyreg",
    "csv",
    "ctypes",
    "curses",
    "dataclasses",
    "datetime",
    "dbm",
    "decimal",
    "difflib",
    "dis",
    "doctest",
    "email",
    "encodings",
    "ensurepip",
    "enum",
    "errno",
    "faulthandler",
    "fcntl",
    "filecmp",
    "fileinput",
    "fnmatch",
    "fractions",
    "ftplib",
    "functools",
    "gc",
    "genericpath",
    "getopt",
    "getpass",
    "gettext",
    "glob",
    "graphlib",
    "grp",
    "gzip",
    "hashlib",
    "heapq",
    "hmac",
    "html",
    "http",
    "idlelib",
    "imaplib",
    "importlib",
    "inspect",
    "io",
    "ipaddress",
    "itertools",
    "json",
    "keyword",
    "linecache",
    "locale",
    "logging",
    "lzma",
    "mailbox",
    "marshal",
    "math",
    "mimetypes",
    "mmap",
    "modulefinder",
    "msvcrt",
    "multiprocessing",
    "netrc",
    "nt",
    "ntpath",
    "nturl2path",
    "numbers",
    "opcode",
    "operator",
    "optparse",
    "os",
    "pathlib",
    "pdb",
    "pickle",
    "pickletools",
    "pkgutil",
    "platform",
    "plistlib",
    "poplib",
    "posix",
    "posixpath",
    "pprint",
    "profile",
    "pstats",
    "pty",
    "pwd",
    "py_compile",
    "pyclbr",
    "pydoc",
    "pydoc_data",
    "pyexpat",
    "queue",
    "quopri",
    "random",
    "re",
    "readline",
    "reprlib",
    "resource",
    "rlcompleter",
    "runpy",
    "sched",
    "secrets",
    "select",
    "selectors",
    "shelve",
    "shlex",
    "shutil",
    "signal",
    "site",
    "smtplib",
    "socket",
    "socketserver",
    "sqlite3",
    "sre_compile",
    "sre_constants",
    "sre_parse",
    "ssl",
    "stat",
    "statistics",
    "string",
    "stringprep",
    "struct",
    "subprocess",
    "symtable",
    "sys",
    "sysconfig",
    "syslog",
    "tabnanny",
    "tarfile",
    "tempfile",
    "termios",
    "textwrap",
    "this",
    "threading",
    "time",
    "timeit",
    "tkinter",
    "token",
    "tokenize",
    "tomllib",
    "trace",
    "traceback",
    "tracemalloc",
    "tty",
    "turtle",
    "turtledemo",
    "types",
    "typing",
    "unicodedata",
    "unittest",
    "urllib",
    "uuid",
    "venv",
    "warnings",
    "wave",
    "weakref",
    "webbrowser",
    "winreg",
    "winsound",
    "wsgiref",
    "xml",
    "xmlrpc",
    "zipapp",
    "zipfile",
    "zipimport",
    "zlib",
    "zoneinfo",
];

const NODE_BUILTINS: [&str; 42] = [
    "assert",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "domain",
    "events",
    "fs",
    "http",
    "http2",
    "https",
    "inspector",
    "module",
    "net",
    "os",
    "path",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "repl",
    "stream",
    "string_decoder",
    "sys",
    "timers",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
];

#[cfg(test)]
mod tests {
    use super::*;

    fn library(lang: Lang, module: &str) -> (String, bool) {
        let found = library_of(lang, module);
        (found.name, found.standard)
    }

    #[test]
    fn python_libraries_are_the_top_level_package() {
        assert_eq!(
            library(Lang::Python, "numpy.linalg"),
            ("numpy".into(), false)
        );
        assert_eq!(library(Lang::Python, "os.path"), ("os".into(), true));
        assert_eq!(
            library(Lang::Python, "collections"),
            ("collections".into(), true)
        );
    }

    #[test]
    fn npm_libraries_keep_their_scope() {
        assert_eq!(
            library(Lang::TypeScript, "@angular/core/http"),
            ("@angular/core".into(), false)
        );
        assert_eq!(
            library(Lang::TypeScript, "rxjs/operators"),
            ("rxjs".into(), false)
        );
        assert_eq!(library(Lang::TypeScript, "three"), ("three".into(), false));
    }

    #[test]
    fn node_builtins_are_standard() {
        assert_eq!(library(Lang::TypeScript, "node:fs"), ("fs".into(), true));
        assert_eq!(library(Lang::TypeScript, "path"), ("path".into(), true));
        assert_eq!(
            library(Lang::TypeScript, "fs/promises"),
            ("fs".into(), true)
        );
    }

    #[test]
    fn rust_crates_are_the_first_segment() {
        assert_eq!(library(Lang::Rust, "serde.de"), ("serde".into(), false));
        assert_eq!(library(Lang::Rust, "std.collections"), ("std".into(), true));
        assert_eq!(library(Lang::Rust, "core"), ("core".into(), true));
    }
}
