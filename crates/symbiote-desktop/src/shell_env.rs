//! The PATH a person's terminal has: an app started from the Dock gets a minimal PATH without nvm, Homebrew or
//! Volta, so programs such as `node` are looked up in the login shell's PATH.

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const FALLBACK_DIRS: [&str; 3] = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];

/// The PATH of the user's login shell, or None when it does not answer in `timeout`.
pub fn login_shell_path(timeout: Duration) -> Option<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut child = Command::new(shell)
        .args(["-l", "-c", "printf '%s' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < timeout => thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                return None;
            }
        }
    }
    let output = child.wait_with_output().ok()?;
    let path = String::from_utf8(output.stdout).ok()?;
    (!path.trim().is_empty()).then(|| path.trim().to_string())
}

/// The login shell's PATH, then the process's own, then the usual system folders.
pub fn merged_path() -> String {
    let mut parts: Vec<String> = Vec::new();
    for source in [
        login_shell_path(Duration::from_secs(5)),
        std::env::var("PATH").ok(),
    ]
    .into_iter()
    .flatten()
    {
        parts.extend(source.split(':').map(str::to_string));
    }
    parts.extend(FALLBACK_DIRS.iter().map(|dir| dir.to_string()));
    let mut seen = std::collections::HashSet::new();
    parts.retain(|part| !part.is_empty() && seen.insert(part.clone()));
    parts.join(":")
}

/// The first executable named `name` in `path`.
pub fn find_program(path: &str, name: &str) -> Option<PathBuf> {
    path.split(':')
        .map(|dir| PathBuf::from(dir).join(name))
        .find(|candidate| candidate.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_program_in_path() {
        assert_eq!(
            find_program("/nonexistent:/bin", "sh"),
            Some(PathBuf::from("/bin/sh"))
        );
        assert_eq!(find_program("/nonexistent", "sh"), None);
    }

    #[test]
    fn merged_path_has_no_duplicates() {
        let path = merged_path();
        let parts: Vec<&str> = path.split(':').collect();
        let unique: std::collections::HashSet<&str> = parts.iter().copied().collect();
        assert_eq!(parts.len(), unique.len());
        assert!(parts.contains(&"/usr/bin"));
    }
}
