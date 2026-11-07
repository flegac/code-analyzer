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
