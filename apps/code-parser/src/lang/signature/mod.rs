//! The one-line declaration of a function or of a piece of data, the same whatever the language:
//! `run(x: u8, y: u8) : bool` for a function, `LIMIT: usize` for data. Visibility and other modifiers are left out.

mod colon;
mod ctype;
mod shape;

use tree_sitter::Node;

use super::Lang;
use crate::graph::NodeKind;

const MAX_CHARS: usize = 200;
const BODY_FIELDS: [&str; 2] = ["body", "value"];
const NOISE_LINES: [&str; 4] = ["@", "#[", "//", "///"];

#[derive(Clone, Copy)]
enum Style {
    /// `name: type` (Rust, Python, TypeScript).
    Colon,
    /// the type before the name (Java, C, C++, GLSL, Slang).
    Ctype,
    /// written as it is in the code.
    Plain,
}

fn style_of(lang: Lang) -> Style {
    if [Lang::Rust, Lang::Python, Lang::TypeScript].contains(&lang.family()) {
        Style::Colon
    } else if [Lang::Java, Lang::Cpp, Lang::Glsl, Lang::Slang].contains(&lang.family()) {
        Style::Ctype
    } else {
        Style::Plain
    }
}

/// The declaration of `extent` without its body or its initial value, as written in the code, on one line.
fn declaration(source: &[u8], extent: Node<'_>) -> Option<String> {
    let text = extent.utf8_text(source).ok()?;
    let body_start = BODY_FIELDS
        .iter()
        .find_map(|field| extent.child_by_field_name(field))
        .map(|body| body.start_byte().saturating_sub(extent.start_byte()));
    let head = match body_start.and_then(|end| text.get(..end)) {
        Some(head) => head.to_owned(),
        None => text
            .lines()
            .find(|line| {
                !line.trim().is_empty()
                    && !NOISE_LINES
                        .iter()
                        .any(|noise| line.trim_start().starts_with(noise))
            })?
            .to_owned(),
    };
    let head = shape::without_visibility_scope(&head);
    let collapsed = head.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed
        .trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '{' | ':' | '=' | ';' | ','));
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// The text before the parameters, the parameters, and the text after them; generics are not parameters.
fn around_parameters(head: &str) -> Option<(&str, &str, &str)> {
    let (mut angle, mut depth, mut open, mut previous) = (0usize, 0usize, None, ' ');
    for (at, c) in head.char_indices() {
        match c {
            '<' if open.is_none() => angle += 1,
            '>' if open.is_none() && angle > 0 && previous != '-' && previous != '=' => angle -= 1,
            '(' if angle == 0 => {
                open.get_or_insert(at);
                depth += 1;
            }
            ')' if open.is_some() => {
                depth -= 1;
                if depth == 0 {
                    let open = open?;
                    return Some((&head[..open], &head[open + 1..at], &head[at + 1..]));
                }
            }
            _ => {}
        }
        previous = c;
    }
    None
}

fn function(style: Style, head: &str) -> Option<String> {
    let (prefix, parameters, suffix) = around_parameters(head)?;
    let (name, returned, parameters) = match style {
        Style::Colon => (
            colon::name_of(prefix),
            colon::return_type(suffix),
            colon::split_parameters(parameters)
                .into_iter()
                .filter_map(colon::parameter)
                .collect::<Vec<_>>(),
        ),
        _ => {
            let (name, returned) = ctype::name_and_return(prefix);
            (
                name,
                returned,
                ctype::split_parameters(parameters)
                    .into_iter()
                    .filter_map(ctype::parameter)
                    .collect(),
            )
        }
    };
    let call = format!("{name}({})", parameters.join(", "));
    Some(if returned.is_empty() {
        call
    } else {
        format!("{call} : {returned}")
    })
}

fn data(style: Style, head: &str) -> String {
    match style {
        Style::Colon => colon::data(head),
        _ => ctype::data(head),
    }
}

/// The uniform signature of a function or method (`name(p: type) : return`) or of data (`name: type`).
pub fn signature_of(lang: Lang, kind: NodeKind, source: &[u8], extent: Node<'_>) -> Option<String> {
    let head = declaration(source, extent)?;
    let style = style_of(lang);
    let uniform = match (style, kind) {
        (Style::Plain, _) => None,
        (_, NodeKind::Function | NodeKind::Method) => function(style, &head),
        _ => Some(data(style, &head)),
    };
    let signature = uniform.filter(|text| !text.is_empty()).unwrap_or(head);
    Some(signature.chars().take(MAX_CHARS).collect())
}
