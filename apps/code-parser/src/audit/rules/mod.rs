//! The rules of each lens; the codes start with the prefix of the lens and are never reused.

mod cycles;
mod data_oriented;
mod data_vault;
mod dead_code;
mod direction;
mod inheritance;
mod size;
mod structure;

use super::engine::Rule;
use super::report::{Involved, Lens};

pub fn for_lens(lens: Lens) -> Vec<Box<dyn Rule>> {
    match lens {
        Lens::DataOriented => data_oriented::rules(),
        Lens::Structure => structure::rules(),
        Lens::DeadCode => dead_code::rules(),
        Lens::DataVault => data_vault::rules(),
    }
}

/// 0 up to `from`, 1 from `to`, a straight line between.
pub(crate) fn ramp(value: f64, from: f64, to: f64) -> f64 {
    ((value - from) / (to - from)).clamp(0.0, 1.0)
}

pub(crate) fn involved(id: &str, role: impl Into<String>) -> Involved {
    Involved {
        id: id.to_owned(),
        role: role.into(),
    }
}

/// `3 methods`, `1 class`, `2 classes`.
pub(crate) fn counted(count: usize, noun: &str) -> String {
    let plural = if count == 1 {
        ""
    } else if noun.ends_with('s') {
        "es"
    } else {
        "s"
    };
    format!("{count} {noun}{plural}")
}

/// The names of `items` for a sentence, cut after `limit`.
pub(crate) fn listed(items: &[String], limit: usize) -> String {
    let mut text = items
        .iter()
        .take(limit)
        .map(|item| format!("`{item}`"))
        .collect::<Vec<_>>()
        .join(", ");
    if items.len() > limit {
        text.push_str(&format!(" and {} more", items.len() - limit));
    }
    text
}
