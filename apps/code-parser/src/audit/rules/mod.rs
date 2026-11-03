//! The rules of each notion; the codes start with the prefix of the notion and are never reused.

mod data_oriented;
mod hierarchy;
mod usage;

use super::engine::Rule;
use super::report::Notion;

pub fn for_notion(notion: Notion) -> Vec<Box<dyn Rule>> {
    match notion {
        Notion::DataOriented => data_oriented::rules(),
        Notion::Hierarchy => hierarchy::rules(),
        Notion::Usage => usage::rules(),
    }
}

/// 0 up to `from`, 1 from `to`, a straight line between.
pub(crate) fn ramp(value: f64, from: f64, to: f64) -> f64 {
    ((value - from) / (to - from)).clamp(0.0, 1.0)
}
