//! A runtime the app bundle carries so it runs on a machine without the app's checkout or a Node.js install: a
//! build step stages it into the bundle's resources as `runtime/<name>` (for example `runtime/node/bin/node` and
//! `runtime/<app>`). A development build has none and falls back to a checkout and the login shell's PATH.

use crate::shell_env;
use std::path::PathBuf;
use tauri::{Manager, Runtime};

/// Where a staged runtime keeps the Node.js binary, relative to `runtime/`.
pub const NODE: &str = "node/bin/node";

/// `runtime/<relative>` in the app bundle's resources, when the bundle carries it.
pub fn bundled<R: Runtime>(app: &tauri::AppHandle<R>, relative: &str) -> Option<PathBuf> {
    let path = app
        .path()
        .resource_dir()
        .ok()?
        .join("runtime")
        .join(relative);
    path.exists().then_some(path)
}

/// The Node.js to run a service with: the one the person configured, the bundled one, or the first in `path`.
pub fn node<R: Runtime>(
    app: &tauri::AppHandle<R>,
    configured: Option<PathBuf>,
    path: &str,
) -> Option<PathBuf> {
    configured
        .or_else(|| bundled(app, NODE))
        .or_else(|| shell_env::find_program(path, "node"))
}
