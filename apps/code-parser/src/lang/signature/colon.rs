//! Languages writing `name: type` (Rust, Python, TypeScript).

use super::shape::{plain_tokens, split_top, typed, without_default, without_generics};

const RECEIVERS: &[&str] = &["self", "cls", "this"];

/// A parameter as `name: type`; `None` for the receiver (`self`, `cls`).
pub fn parameter(text: &str) -> Option<String> {
    let text = without_default(text);
    let (name, ty) = text
        .split_once(':')
        .map_or((text, ""), |(name, ty)| (name, ty.trim()));
    let tokens: Vec<String> = plain_tokens(&name.replace('&', " "))
        .into_iter()
        .filter(|token| !token.starts_with('\''))
        .collect();
    let last = tokens.last()?;
    (!RECEIVERS.contains(&last.as_str())).then(|| typed(&tokens.join(" "), ty))
}

/// `name`, from what precedes the parameters (`pub async fn run`).
pub fn name_of(prefix: &str) -> String {
    plain_tokens(&without_generics(prefix))
        .pop()
        .unwrap_or_default()
}

/// The return type from what follows the parameters (`-> bool where T: Copy`, `: number`).
pub fn return_type(suffix: &str) -> String {
    let suffix = suffix
        .trim()
        .trim_start_matches("->")
        .trim_start_matches(':')
        .trim();
    let suffix = suffix.split(" where ").next().unwrap_or(suffix);
    suffix.trim().to_owned()
}

/// A piece of data as `name: type`: `pub const LIMIT: usize`, `private readonly x: number`.
pub fn data(head: &str) -> String {
    let head = without_default(head);
    let (name, ty) = head
        .split_once(':')
        .map_or((head, ""), |(name, ty)| (name, ty.trim()));
    typed(plain_tokens(name).last().map_or("", String::as_str), ty)
}

pub fn split_parameters(text: &str) -> Vec<&str> {
    split_top(text, ',')
}
