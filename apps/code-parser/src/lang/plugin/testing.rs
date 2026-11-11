//! Marks the tests of a file, from the `tests` rules of its plugin.

use std::collections::{HashMap, HashSet};

use regex::{Regex, RegexSet};

use super::manifest::Tests;
use crate::facts::{Def, FileFacts};
use crate::graph::{AttrValue, TEST_ATTR};

pub struct TestRules {
    paths: RegexSet,
    names: Vec<(Option<String>, Regex)>,
    markers: RegexSet,
}

impl TestRules {
    pub fn new(tests: &Tests) -> Result<Self, String> {
        let set = |patterns: &[String]| RegexSet::new(patterns).map_err(|error| error.to_string());
        let names = tests
            .names
            .iter()
            .map(|name| {
                Regex::new(&name.pattern)
                    .map(|pattern| (name.kind.clone(), pattern))
                    .map_err(|error| error.to_string())
            })
            .collect::<Result<_, _>>()?;
        Ok(Self {
            paths: set(&tests.paths)?,
            names,
            markers: set(&tests.markers)?,
        })
    }

    /// Marks the file and the definitions that are tests, and whatever a test definition holds.
    pub fn mark(&self, facts: &mut FileFacts, source: &[u8]) {
        facts.is_test = self.paths.is_match(&facts.file);
        let text = String::from_utf8_lossy(source);
        let lines: Vec<&str> = text.lines().collect();
        let parents: HashMap<&str, &str> = facts
            .defs
            .iter()
            .filter_map(|def| Some((def.path.as_str(), def.parent.as_deref()?)))
            .collect();
        let own: HashSet<&str> = facts
            .defs
            .iter()
            .filter(|def| facts.is_test || self.named(def) || self.marked(&lines, def.line))
            .map(|def| def.path.as_str())
            .collect();
        let flagged: HashSet<String> = facts
            .defs
            .iter()
            .filter(|def| within(&own, &parents, &def.path))
            .map(|def| def.path.clone())
            .collect();
        for def in &mut facts.defs {
            if flagged.contains(&def.path) {
                def.attrs
                    .insert(TEST_ATTR.to_owned(), AttrValue::Bool(true));
            }
        }
    }

    fn named(&self, def: &Def) -> bool {
        let kind = format!("{:?}", def.kind).to_lowercase();
        self.names.iter().any(|(wanted, pattern)| {
            wanted.as_deref().is_none_or(|wanted| wanted == kind) && pattern.is_match(&def.name)
        })
    }

    /// Whether the first line of a definition, or the attribute lines right above it, hold a marker.
    fn marked(&self, lines: &[&str], line: u32) -> bool {
        if self.markers.is_empty() {
            return false;
        }
        let Some(first) = (line as usize).checked_sub(1) else {
            return false;
        };
        let own = lines.get(first).copied().unwrap_or_default();
        let above = lines[..first.min(lines.len())]
            .iter()
            .rev()
            .map(|text| text.trim())
            .take_while(|text| text.starts_with("#[") || text.starts_with('@'));
        std::iter::once(own.trim())
            .chain(above)
            .any(|text| self.markers.is_match(text))
    }
}

/// Whether the definition, or one of the definitions holding it, is in `own`.
fn within(own: &HashSet<&str>, parents: &HashMap<&str, &str>, path: &str) -> bool {
    let mut current = Some(path);
    while let Some(at) = current {
        if own.contains(at) {
            return true;
        }
        current = parents.get(at).copied();
    }
    false
}
