//! What a test is in a language: data the parser applies to the definitions of every file.

use super::*;

/// How the tests of a language are recognised; every pattern is a regular expression.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tests {
    /// Paths of test files or folders (`(^|/)tests?/`): everything a matching file defines is a test, and so is its module.
    #[serde(default)]
    pub paths: Vec<String>,
    /// Names of tests, for the definitions of one kind (`function`, `class`...) or of any kind.
    #[serde(default)]
    pub names: Vec<TestName>,
    /// Lines of attributes or decorators above a definition (`#[test]`, `@Test`), or on its first line, marking a test.
    #[serde(default)]
    pub markers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TestName {
    /// Kind of definition the pattern is for (`function`, `method`, `class`...); any kind when absent.
    #[serde(default)]
    pub kind: Option<String>,
    pub pattern: String,
}

impl Tests {
    pub fn validate(&self) -> Result<(), String> {
        let patterns = self
            .paths
            .iter()
            .map(|pattern| ("paths", pattern))
            .chain(self.names.iter().map(|name| ("names", &name.pattern)))
            .chain(self.markers.iter().map(|pattern| ("markers", pattern)));
        for (key, pattern) in patterns {
            regex::Regex::new(pattern).map_err(|error| format!("tests.{key}: {error}"))?;
        }
        Ok(())
    }
}
