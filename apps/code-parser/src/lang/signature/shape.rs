//! Text helpers shared by the signature normalisers: splitting, modifiers, names.

const MODIFIERS: &[&str] = &[
    "pub",
    "public",
    "private",
    "protected",
    "internal",
    "static",
    "final",
    "abstract",
    "virtual",
    "override",
    "const",
    "constexpr",
    "extern",
    "inline",
    "readonly",
    "async",
    "export",
    "default",
    "declare",
    "unsafe",
    "let",
    "var",
    "val",
    "mut",
    "ref",
    "volatile",
    "register",
    "synchronized",
    "native",
    "transient",
    "sealed",
    "partial",
    "in",
    "out",
    "inout",
    "fn",
    "def",
    "function",
    "func",
    "mutable",
    "explicit",
    "friend",
];

pub fn is_modifier(token: &str) -> bool {
    MODIFIERS.contains(&token) || token.starts_with('@') || token.starts_with("pub(")
}

/// The text with every `<...>` group removed (the arrow `->` and `=>` are not brackets).
pub fn without_generics(text: &str) -> String {
    let mut depth = 0usize;
    let mut out = String::new();
    let mut previous = ' ';
    for c in text.chars() {
        match c {
            '<' => depth += 1,
            '>' if depth > 0 && previous != '-' && previous != '=' => depth -= 1,
            _ if depth == 0 => out.push(c),
            _ => {}
        }
        previous = c;
    }
    out
}

/// The pieces of the text between top-level separators.
pub fn split_top(text: &str, separator: char) -> Vec<&str> {
    let (mut depth, mut start, mut previous) = (0i32, 0usize, ' ');
    let mut pieces = Vec::new();
    for (at, c) in text.char_indices() {
        match c {
            '(' | '[' | '{' | '<' => depth += 1,
            ')' | ']' | '}' => depth -= 1,
            '>' if previous != '-' && previous != '=' => depth -= 1,
            c if c == separator && depth == 0 => {
                pieces.push(&text[start..at]);
                start = at + c.len_utf8();
            }
            _ => {}
        }
        previous = c;
    }
    pieces.push(&text[start..]);
    pieces
        .into_iter()
        .map(str::trim)
        .filter(|piece| !piece.is_empty())
        .collect()
}

/// The text before a top-level `=` (the default value or the initial value).
pub fn without_default(text: &str) -> &str {
    let bytes = text.as_bytes();
    let mut depth = 0i32;
    for (at, &b) in bytes.iter().enumerate() {
        match b {
            b'(' | b'[' | b'{' | b'<' => depth += 1,
            b')' | b']' | b'}' | b'>' => depth -= 1,
            b'=' if depth <= 0 => {
                let before = at.checked_sub(1).map(|i| bytes[i]);
                let after = bytes.get(at + 1).copied();
                if after != Some(b'=')
                    && after != Some(b'>')
                    && !matches!(before, Some(b'=' | b'!' | b'<' | b'>' | b'-'))
                {
                    return text[..at].trim_end();
                }
            }
            _ => {}
        }
    }
    text.trim_end()
}

/// The tokens of a text with the visibility and other modifiers removed, `pub(crate)` included.
pub fn plain_tokens(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut skipping = false;
    for token in text.split_whitespace() {
        if skipping {
            skipping = !token.ends_with(')');
        } else if token.starts_with("pub(") {
            skipping = !token.ends_with(')');
        } else if !is_modifier(token) {
            tokens.push(token.to_owned());
        }
    }
    tokens
}

/// The identifier ending the text, and what comes before it.
pub fn split_last_identifier(text: &str) -> (String, String) {
    let text = text.trim_end();
    let start = text
        .char_indices()
        .rev()
        .take_while(|(_, c)| c.is_alphanumeric() || matches!(c, '_' | ':' | '~' | '$'))
        .last()
        .map_or(text.len(), |(at, _)| at);
    (
        text[start..].to_owned(),
        text[..start].trim_end().to_owned(),
    )
}

/// A type written with spaces around its stars and ampersands (`int *`) tightened (`int*`).
pub fn tight(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace(" *", "*")
        .replace(" &", "&")
}

/// `name: type`, or the name alone.
pub fn typed(name: &str, ty: &str) -> String {
    if ty.is_empty() {
        name.to_owned()
    } else {
        format!("{name}: {ty}")
    }
}

/// The text without the scope of a Rust visibility: `pub(crate) fn run` is `pub fn run`.
pub fn without_visibility_scope(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("pub(") {
        out.push_str(&rest[..at + 3]);
        rest = rest[at + 3..]
            .find(')')
            .map_or("", |close| &rest[at + 3 + close + 1..]);
    }
    out + rest
}
