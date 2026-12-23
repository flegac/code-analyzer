//! Fetches git repositories with the `git` program.

use std::io::Read;
use std::net::{IpAddr, ToSocketAddrs};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::server::port::GitFetcher;

const TIMEOUT: Duration = Duration::from_secs(600);
const POLL: Duration = Duration::from_millis(50);
const MAX_MESSAGE: usize = 500;

/// Clones with `git clone --depth 1`, over https only: no other transport (`file`, `ssh`, `ext`...) is ever followed.
#[derive(Debug, Clone)]
pub struct GitCli {
    protocols: &'static str,
}

impl GitCli {
    pub fn new() -> Self {
        Self { protocols: "https" }
    }

    /// Allows other transports, for the tests that clone a local repository.
    #[cfg(test)]
    fn allowing(protocols: &'static str) -> Self {
        Self { protocols }
    }
}

impl Default for GitCli {
    fn default() -> Self {
        Self::new()
    }
}

impl GitFetcher for GitCli {
    fn fetch(
        &self,
        uri: &str,
        reference: Option<&str>,
        target: &Path,
        private_network: bool,
    ) -> Result<(), String> {
        let mut command = Command::new("git");
        // a repository must not plant links pointing at the files of the server
        command.args(["-c", "core.symlinks=false"]);
        if !private_network {
            public_address(uri)?;
            // nor send the server elsewhere once its address is checked
            command.args(["-c", "http.followRedirects=false"]);
        }
        command
            .args([
                "clone",
                "--quiet",
                "--depth",
                "1",
                "--single-branch",
                "--no-tags",
            ])
            .args(reference.into_iter().flat_map(|name| ["--branch", name]))
            .args(["--", uri])
            .arg(target)
            .env("GIT_ALLOW_PROTOCOL", self.protocols)
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let mut child = command.spawn().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                "git is not installed on the server".to_owned()
            } else {
                format!("cannot run git: {error}")
            }
        })?;

        // the message is read on its own thread: a full pipe would stop git
        let mut stderr = child.stderr.take();
        let reader = thread::spawn(move || {
            let mut text = String::new();
            if let Some(pipe) = stderr.as_mut() {
                let _ = pipe.read_to_string(&mut text);
            }
            text
        });

        let deadline = Instant::now() + TIMEOUT;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if Instant::now() < deadline => thread::sleep(POLL),
                Ok(None) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("git took more than {} s", TIMEOUT.as_secs()));
                }
                Err(error) => return Err(format!("cannot wait for git: {error}")),
            }
        };
        let message = reader.join().unwrap_or_default();
        if status.success() {
            Ok(())
        } else {
            let message = message.trim();
            let start = message.len().saturating_sub(MAX_MESSAGE);
            let start = (start..=message.len())
                .find(|&at| message.is_char_boundary(at))
                .unwrap_or(0);
            Err(format!("git clone failed: {}", &message[start..]))
        }
    }
}

/// Refuses an address leading into the network of the server, so that it cannot be used to reach what only it can.
fn public_address(uri: &str) -> Result<(), String> {
    let authority = uri
        .strip_prefix("https://")
        .and_then(|rest| rest.split(['/', '?', '#']).next())
        .unwrap_or_default();
    let host = authority.rsplit('@').next().unwrap_or_default();
    let has_port = host
        .rsplit_once(':')
        .is_some_and(|(_, port)| !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()));
    let target = if has_port {
        host.to_owned()
    } else {
        format!("{host}:443")
    };
    let mut addresses = target
        .to_socket_addrs()
        .map_err(|error| format!("cannot find {host}: {error}"))?
        .peekable();
    if addresses.peek().is_none() || addresses.any(|address| !is_public(address.ip())) {
        return Err(format!("{host} is not a public address"));
    }
    Ok(())
}

fn is_public(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => {
            let [first, second, ..] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_multicast()
                || first == 0
                // shared address space of the providers
                || (first == 100 && (64..128).contains(&second))
                || first >= 240)
        }
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_public(IpAddr::V4(v4)),
            None => {
                let first = v6.segments()[0];
                // global unicast only
                (first & 0xe000) == 0x2000
            }
        },
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_public_addresses_are_fetched_from() {
        for uri in [
            "https://127.0.0.1/a/b",
            "https://localhost:8443/a/b",
            "https://10.1.2.3/a/b",
            "https://user@192.168.0.1/a/b",
            "https://169.254.169.254/latest/meta",
            "https://[::1]/a/b",
            "https://[::ffff:127.0.0.1]/a/b",
            "https://[fd00::1]:443/a/b",
        ] {
            assert!(super::public_address(uri).is_err(), "{uri}");
        }
        assert!(super::public_address("https://8.8.8.8/a/b").is_ok());
        assert!(super::public_address("https://[2001:4860:4860::8888]:443/a/b").is_ok());
    }

    use std::fs;

    use super::*;

    fn git(folder: &Path, args: &[&str]) -> bool {
        Command::new("git")
            .args(["-c", "user.name=test", "-c", "user.email=test@example.org"])
            .args(args)
            .current_dir(folder)
            .output()
            .is_ok_and(|output| output.status.success())
    }

    #[test]
    fn clones_the_last_commit_of_a_repository() {
        let origin = tempfile::tempdir().unwrap();
        if !git(
            origin.path(),
            &["init", "--quiet", "--initial-branch", "main"],
        ) {
            return; // git is not available here
        }
        fs::write(origin.path().join("app.py"), "def run():\n    return 1\n").unwrap();
        assert!(git(origin.path(), &["add", "."]));
        assert!(git(origin.path(), &["commit", "--quiet", "-m", "first"]));
        let work = tempfile::tempdir().unwrap();
        let target = work.path().join("repo");
        let uri = format!("file://{}", origin.path().display());

        GitCli::allowing("file")
            .fetch(&uri, Some("main"), &target, true)
            .unwrap();

        assert!(target.join("app.py").is_file());
    }

    #[test]
    fn only_https_is_followed_by_default() {
        let origin = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let uri = format!("file://{}", origin.path().display());

        let outcome = GitCli::new().fetch(&uri, None, &work.path().join("repo"), true);

        assert!(outcome.is_err());
    }
}
