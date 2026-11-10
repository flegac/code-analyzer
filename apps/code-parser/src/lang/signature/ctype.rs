//! Languages writing the type before the name (Java, C, C++, GLSL, Slang).

use super::shape::{plain_tokens, split_last_identifier, split_top, tight, typed, without_default};

/// `(name, type)` of `final int *x[3]`: the stars and the array go to the type.
fn name_and_type(text: &str) -> (String, String) {
    let text = without_default(text);
    let (head, array) = text
        .find('[')
        .map_or((text, ""), |at| (&text[..at], &text[at..]));
    let (name, before) = split_last_identifier(head);
    let ty = tight(&plain_tokens(&before).join(" "));
    (name, format!("{ty}{array}"))
}

/// A parameter as `name: type`; a lone type stays as it is, `void` is no parameter.
pub fn parameter(text: &str) -> Option<String> {
    let text = text.trim();
    if text == "void" || text.is_empty() {
        return None;
    }
    let (name, ty) = name_and_type(text);
    Some(if ty.is_empty() {
        name
    } else {
        typed(&name, &ty)
    })
}

/// `(name, return type)` from what precedes the parameters (`public static int run`).
pub fn name_and_return(prefix: &str) -> (String, String) {
    let (name, ty) = name_and_type(prefix);
    (name, if ty == "void" { String::new() } else { ty })
}

/// A piece of data as `name: type`.
pub fn data(head: &str) -> String {
    let (name, ty) = name_and_type(head);
    typed(&name, &ty)
}

pub fn split_parameters(text: &str) -> Vec<&str> {
    split_top(text, ',')
}
