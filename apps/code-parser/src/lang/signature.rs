//! The one-line declaration of a function or of a piece of data, as the code writes it (`fn run(x: u8) -> bool`, `LIMIT: usize`).

use tree_sitter::Node;

const MAX_CHARS: usize = 200;
const BODY_FIELDS: [&str; 2] = ["body", "value"];
const NOISE_LINES: [&str; 4] = ["@", "#[", "//", "///"];

/// The declaration of `extent` without its body or its initial value, on one line.
pub fn signature_of(source: &[u8], extent: Node<'_>) -> Option<String> {
    let text = extent.utf8_text(source).ok()?;
    let body_start = BODY_FIELDS
        .iter()
        .find_map(|field| extent.child_by_field_name(field))
        .map(|body| body.start_byte().saturating_sub(extent.start_byte()));
    let declaration = match body_start.and_then(|end| text.get(..end)) {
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
    let collapsed = declaration.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed
        .trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '{' | ':' | '=' | ';' | ','));
    (!trimmed.is_empty()).then(|| trimmed.chars().take(MAX_CHARS).collect())
}
