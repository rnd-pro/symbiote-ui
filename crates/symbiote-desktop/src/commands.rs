//! The commands the page may call (`symbiote-ui/desktop`).

use crate::capture::{self, Rect, Snapshot};
use crate::supervisor::Status;
use crate::DesktopExt;
use tauri::{AppHandle, Runtime, Webview};

/// A snapshot of the calling window's page, or of a region of it.
#[tauri::command]
pub async fn capture_webview<R: Runtime>(
    webview: Webview<R>,
    rect: Option<Rect>,
) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || capture::capture(&webview, rect))
        .await
        .map_err(|error| error.to_string())?
}

/// A supervised service's state.
#[tauri::command]
pub fn service_status<R: Runtime>(app: AppHandle<R>, id: Option<String>) -> Result<Status, String> {
    app.services()
        .find(id.as_deref())
        .map(|service| service.status())
        .ok_or_else(|| "no such service".into())
}

/// Restarts a supervised service and answers once it is running again.
#[tauri::command]
pub async fn service_restart<R: Runtime>(
    app: AppHandle<R>,
    id: Option<String>,
) -> Result<Status, String> {
    let service = app
        .services()
        .find(id.as_deref())
        .ok_or_else(|| "no such service".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        service.restart()?;
        Ok(service.status())
    })
    .await
    .map_err(|error| error.to_string())?
}
