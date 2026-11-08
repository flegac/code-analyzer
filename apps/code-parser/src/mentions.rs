//! How often each name is written in the code base. The graph cannot see everything that uses a name (a function given as a
//! value, a class handed to a framework, a path through a module), but the text shows it.

use std::collections::HashMap;

use crate::graph::{AttrValue, CodeGraph, Origin};

pub type Mentions = HashMap<String, u32>;

/// The words of a source (letters, digits and `_`, not starting with a digit), counted.
pub fn count(source: &[u8]) -> Mentions {
    let mut counts: HashMap<&[u8], u32> = HashMap::new();
    let mut start = None;
    for (position, &byte) in source.iter().enumerate() {
        let word = byte.is_ascii_alphanumeric() || byte == b'_';
        match (start, word) {
            (None, true) if !byte.is_ascii_digit() => start = Some(position),
            (None, true) => start = Some(usize::MAX),
            (Some(from), false) => {
                if from != usize::MAX {
                    *counts.entry(&source[from..position]).or_default() += 1;
                }
                start = None;
            }
            _ => {}
        }
    }
    if let Some(from) = start.filter(|&from| from != usize::MAX) {
        *counts.entry(&source[from..]).or_default() += 1;
    }
    counts
        .into_iter()
        .map(|(word, times)| (String::from_utf8_lossy(word).into_owned(), times))
        .collect()
}

pub fn merge(total: &mut Mentions, part: Mentions) {
    for (word, times) in part {
        *total.entry(word).or_default() += times;
    }
}

/// Writes to the code of the project how many times its name is written (its own declaration included), as `mentions`.
pub fn annotate(graph: &mut CodeGraph, mentions: &Mentions) {
    for node in &mut graph.nodes {
        let kind = node.kind;
        if node.origin != Origin::Internal
            || !(kind.is_data() || kind.is_transformation() || kind.is_type())
        {
            continue;
        }
        let times = mentions.get(&node.name).copied().unwrap_or(0);
        node.attrs
            .insert("mentions".to_owned(), AttrValue::Number(times));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_the_words_of_a_source() {
        let counts = count(b"fn run(x1: u8) { run(2); let _y = 3run; }");
        assert_eq!(counts["run"], 2);
        assert_eq!(counts["x1"], 1);
        assert_eq!(counts["_y"], 1);
        assert!(!counts.contains_key("3run"));
        assert!(!counts.contains_key("2"));
    }
}
