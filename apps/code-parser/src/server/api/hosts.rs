//! Which names the server answers under: the local ones, and those it is deployed under.

/// The names a request may be addressed to (its `Host`) and the pages that may call the server (their `Origin`): the
/// local ones, so that a page served under another name (DNS rebinding) is refused, and the ones the server is
/// deployed under.
#[derive(Debug, Clone, Default)]
pub struct HostPolicy {
    deployed: Vec<String>,
}

impl HostPolicy {
    /// Also allows `names` (host names, without port: `code.example.com`).
    pub fn allowing(names: impl IntoIterator<Item = String>) -> Self {
        Self {
            deployed: names
                .into_iter()
                .map(|name| name.trim().to_ascii_lowercase())
                .filter(|name| !name.is_empty())
                .collect(),
        }
    }

    /// Whether a request may be addressed to `host` (`name` or `name:port`).
    pub fn allows_host(&self, host: &str) -> bool {
        let name = name_of(host).to_ascii_lowercase();
        matches!(name.as_str(), "localhost" | "127.0.0.1" | "[::1]")
            || self.deployed.contains(&name)
    }

    /// Whether a page of `origin` (`scheme://host[:port]`) may call the server.
    pub fn allows_origin(&self, origin: &str) -> bool {
        self.allows_host(origin.split("://").last().unwrap_or(origin))
    }
}

fn name_of(host: &str) -> &str {
    if host.starts_with('[') {
        host.split_inclusive(']').next().unwrap_or_default()
    } else {
        host.split(':').next().unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_the_local_names_only_by_default() {
        let policy = HostPolicy::default();

        assert!(policy.allows_host("localhost:4201"));
        assert!(policy.allows_host("[::1]:4201"));
        assert!(!policy.allows_host("localhost.evil.example"));
        assert!(policy.allows_origin("http://127.0.0.1:4200"));
        assert!(!policy.allows_origin("https://evil.example"));
    }

    #[test]
    fn allows_the_names_it_is_deployed_under() {
        let policy = HostPolicy::allowing(["Code.Example.com".to_owned()]);

        assert!(policy.allows_host("code.example.com:8080"));
        assert!(policy.allows_origin("https://code.example.com"));
        assert!(!policy.allows_host("example.com"));
    }

    #[test]
    fn an_empty_name_allows_nothing() {
        assert!(!HostPolicy::allowing([String::new(), " ".to_owned()]).allows_host(""));
    }
}
