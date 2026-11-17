//! Fetches git repositories with the `git` program.

use std::io::Read;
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
    fn fetch(&self, uri: &str, reference: Option<&str>, target: &Path) -> Result<(), String> {
        let mut command = Command::new("git");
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

#[cfg(test)]
mod tests {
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
            .fetch(&uri, Some("main"), &target)
            .unwrap();

        assert!(target.join("app.py").is_file());
    }

    #[test]
    fn only_https_is_followed_by_default() {
        let origin = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let uri = format!("file://{}", origin.path().display());

        let outcome = GitCli::new().fetch(&uri, None, &work.path().join("repo"));

        assert!(outcome.is_err());
    }
}
