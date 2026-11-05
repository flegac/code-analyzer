//! Module naming of Cargo crates.

use std::path::Path;

/// Module id and crate prefix of a Rust file. The crate is the nearest folder holding a
/// `Cargo.toml`; `src/` is dropped, `mod.rs` stands for its folder and `lib.rs` for the crate.
pub fn rust_cargo_module(rel: &str, root: &Path) -> (String, Vec<String>) {
    let segments: Vec<&str> = rel.split('/').collect();
    let crate_depth = (0..segments.len())
        .rev()
        .find(|&depth| {
            root.join(segments[..depth].join("/"))
                .join("Cargo.toml")
                .is_file()
        })
        .unwrap_or(0);
    let prefix: Vec<String> = segments[..crate_depth]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();

    let mut inner = &segments[crate_depth..];
    if inner.first() == Some(&"src") {
        inner = &inner[1..];
    }
    let (file, dirs) = match inner.split_last() {
        Some((file, dirs)) => (file.strip_suffix(".rs").unwrap_or(file), dirs),
        None => ("", &[][..]),
    };

    let mut path: Vec<String> = dirs.iter().map(|s| (*s).to_owned()).collect();
    let has_library = root
        .join(segments[..segments.len() - 1].join("/"))
        .join("lib.rs")
        .is_file();
    match file {
        "mod" => {}
        "lib" if dirs.is_empty() => {}
        "main" if dirs.is_empty() && !has_library => {}
        other => path.push(other.to_owned()),
    }

    let mut id: Vec<String> = prefix.clone();
    id.extend(path);
    if id.is_empty() {
        id.push("crate".to_owned());
    }
    (id.join("."), prefix)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_rust_modules_without_cargo_manifest() {
        let root = Path::new("/definitely/not/there");
        assert_eq!(rust_cargo_module("src/lib.rs", root).0, "crate");
        assert_eq!(rust_cargo_module("src/graph.rs", root).0, "graph");
        assert_eq!(rust_cargo_module("src/lang/mod.rs", root).0, "lang");
        assert_eq!(rust_cargo_module("src/lang/other.rs", root).0, "lang.other");
    }
}
