//! Which library an external module belongs to, and whether it is part of the language's standard library.
//!
//! The parser marks every node outside the parsed tree as external; this tells libraries from one
//! another (`numpy`, `@angular/core`, `serde`) and the standard ones (`os`, `node:fs`, `std`) from the rest.

use crate::lang::Lang;

mod standard;

use self::standard::*;

/// The library an external module comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Library {
    pub name: String,
    /// Shipped with the language itself: `os`, `fs`, `std`.
    pub standard: bool,
}

/// The library of an external module id (`numpy.linalg`, `@angular/core/http`, `std.collections`).
pub fn library_of(lang: Lang, module: &str) -> Library {
    match lang.family() {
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

#[cfg(test)]
mod tests;
