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
        Lang::Java => java_library(module),
        Lang::Cpp => cpp_library(module),
        Lang::Sql => Library {
            name: first_segment(module, '.').to_owned(),
            standard: false,
        },
        Lang::Glsl => Library {
            name: first_segment(module, '/').to_owned(),
            standard: false,
        },
        Lang::Slang => {
            let name = first_segment(module, '.');
            Library {
                name: name.to_owned(),
                standard: SLANG_STANDARD.contains(&name),
            }
        }
        // a plugin added at run time knows no standard library
        _ => Library {
            name: first_segment(module, '.').to_owned(),
            standard: false,
        },
    }
}

/// `java.util` is the standard library; `org.springframework.web` belongs to `org.springframework`.
fn java_library(module: &str) -> Library {
    let mut parts = module.split('.');
    let first = parts.next().unwrap_or(module);
    let standard = JAVA_STANDARD.contains(&first)
        || (first == "com" && module.starts_with("com.sun."))
        || (first == "org"
            && ["org.w3c", "org.xml", "org.ietf", "org.omg"]
                .iter()
                .any(|p| module.starts_with(p)));
    if standard {
        return Library {
            name: first.to_owned(),
            standard,
        };
    }
    let name = match parts.next() {
        Some(second) if matches!(first, "com" | "org" | "net" | "io" | "de" | "fr" | "edu") => {
            format!("{first}.{second}")
        }
        _ => first.to_owned(),
    };
    Library { name, standard }
}

/// The header `<vector>` or `<stdio.h>` is the standard library; `<boost/asio.hpp>` belongs to `boost`.
fn cpp_library(module: &str) -> Library {
    let first = first_segment(module, '/');
    let stem = first.split('.').next().unwrap_or(first);
    let standard = CPP_STANDARD.contains(&module) || first == "sys" || first == "bits";
    Library {
        name: if standard { "std" } else { stem }.to_owned(),
        standard,
    }
}

fn first_segment(module: &str, separator: char) -> &str {
    module.split(separator).next().unwrap_or(module)
}

const JAVA_STANDARD: [&str; 4] = ["java", "javax", "jdk", "sun"];

const SLANG_STANDARD: [&str; 4] = ["slang", "glsl", "hlsl", "core"];

const CPP_STANDARD: [&str; 147] = [
    "algorithm",
    "any",
    "array",
    "atomic",
    "barrier",
    "bit",
    "bitset",
    "cassert",
    "cctype",
    "cerrno",
    "cfenv",
    "cfloat",
    "charconv",
    "chrono",
    "cinttypes",
    "climits",
    "clocale",
    "cmath",
    "codecvt",
    "compare",
    "complex",
    "concepts",
    "condition_variable",
    "coroutine",
    "csetjmp",
    "csignal",
    "cstdarg",
    "cstddef",
    "cstdint",
    "cstdio",
    "cstdlib",
    "cstring",
    "ctime",
    "cuchar",
    "cwchar",
    "cwctype",
    "deque",
    "exception",
    "execution",
    "expected",
    "filesystem",
    "format",
    "forward_list",
    "fstream",
    "functional",
    "future",
    "initializer_list",
    "iomanip",
    "ios",
    "iosfwd",
    "iostream",
    "istream",
    "iterator",
    "latch",
    "limits",
    "list",
    "locale",
    "map",
    "mdspan",
    "memory",
    "memory_resource",
    "mutex",
    "new",
    "numbers",
    "numeric",
    "optional",
    "ostream",
    "print",
    "queue",
    "random",
    "ranges",
    "ratio",
    "regex",
    "scoped_allocator",
    "semaphore",
    "set",
    "shared_mutex",
    "source_location",
    "span",
    "spanstream",
    "sstream",
    "stack",
    "stacktrace",
    "stdexcept",
    "stdfloat",
    "stop_token",
    "streambuf",
    "string",
    "string_view",
    "strstream",
    "syncstream",
    "system_error",
    "thread",
    "tuple",
    "type_traits",
    "typeindex",
    "typeinfo",
    "unordered_map",
    "unordered_set",
    "utility",
    "valarray",
    "variant",
    "vector",
    "version",
    "assert.h",
    "complex.h",
    "ctype.h",
    "errno.h",
    "fenv.h",
    "float.h",
    "inttypes.h",
    "iso646.h",
    "limits.h",
    "locale.h",
    "math.h",
    "setjmp.h",
    "signal.h",
    "stdalign.h",
    "stdarg.h",
    "stdatomic.h",
    "stdbool.h",
    "stddef.h",
    "stdint.h",
    "stdio.h",
    "stdlib.h",
    "stdnoreturn.h",
    "string.h",
    "tgmath.h",
    "threads.h",
    "time.h",
    "uchar.h",
    "wchar.h",
    "wctype.h",
    "unistd.h",
    "fcntl.h",
    "dirent.h",
    "pthread.h",
    "dlfcn.h",
    "poll.h",
    "regex.h",
    "strings.h",
    "termios.h",
    "utime.h",
    "malloc.h",
    "memory.h",
    "getopt.h",
    "windows.h",
];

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
    fn java_packages_belong_to_their_organisation() {
        assert_eq!(library(Lang::Java, "java.util"), ("java".into(), true));
        assert_eq!(library(Lang::Java, "javax.swing"), ("javax".into(), true));
        assert_eq!(
            library(Lang::Java, "org.springframework.web"),
            ("org.springframework".into(), false)
        );
        assert_eq!(library(Lang::Java, "lombok"), ("lombok".into(), false));
    }

    #[test]
    fn cpp_headers_are_standard_or_a_library_folder() {
        assert_eq!(library(Lang::Cpp, "vector"), ("std".into(), true));
        assert_eq!(library(Lang::Cpp, "stdio.h"), ("std".into(), true));
        assert_eq!(library(Lang::Cpp, "sys/stat.h"), ("std".into(), true));
        assert_eq!(
            library(Lang::Cpp, "boost/asio.hpp"),
            ("boost".into(), false)
        );
        assert_eq!(library(Lang::Cpp, "SDL.h"), ("SDL".into(), false));
    }

    #[test]
    fn slang_core_modules_are_standard() {
        assert_eq!(library(Lang::Slang, "slang"), ("slang".into(), true));
        assert_eq!(library(Lang::Slang, "lighting"), ("lighting".into(), false));
    }

    #[test]
    fn rust_crates_are_the_first_segment() {
        assert_eq!(library(Lang::Rust, "serde.de"), ("serde".into(), false));
        assert_eq!(library(Lang::Rust, "std.collections"), ("std".into(), true));
        assert_eq!(library(Lang::Rust, "core"), ("core".into(), true));
    }
}
