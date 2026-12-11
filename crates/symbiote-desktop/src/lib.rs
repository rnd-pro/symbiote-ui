//! A Tauri 2 plugin for Symbiote UI applications that run as a local web service in a desktop window. The app keeps
//! its own configuration, window, identifier and bundle; this crate supervises its service (start, health check,
//! restart, stop on exit), finds programs in the login shell's PATH or in the runtime the bundle carries, loads
//! settings, keeps the page drawing in a covered window and lets the page take snapshots of its own window. Nothing in it names an application.
//!
//! The page calls the commands through `symbiote-ui/desktop` (`plugin:symbiote-desktop|<command>`); an app allows
//! them with the `symbiote-desktop:default` permission, scoped to its service's URL when the page is remote.

pub mod capture;
mod commands;
pub mod runtime;
pub mod settings;
pub mod shell_env;
pub mod supervisor;
pub mod visibility;

use std::sync::{Arc, Mutex};
use supervisor::Supervisor;
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, RunEvent, Runtime};

/// The commands' protocol; `symbiote-ui/desktop` refuses a different one.
pub const PROTOCOL: u32 = 1;

/// The variable a service reads its shell's pid from (`watchParentProcess` in `symbiote-ui/desktop/node`).
pub const PARENT_PID_ENV: &str = "SYMBIOTE_DESKTOP_PARENT_PID";

/// The services the shell supervises; the plugin stops them when the app exits.
#[derive(Default)]
pub struct Services(Mutex<Vec<Arc<Supervisor>>>);

impl Services {
    pub fn add(&self, supervisor: Arc<Supervisor>) {
        self.0.lock().unwrap().push(supervisor);
    }

    /// The service with this id, or the first one.
    pub fn find(&self, id: Option<&str>) -> Option<Arc<Supervisor>> {
        let services = self.0.lock().unwrap();
        match id {
            Some(id) => services
                .iter()
                .find(|service| service.status().id == id)
                .cloned(),
            None => services.first().cloned(),
        }
    }

    pub fn stop_all(&self) {
        for service in self.0.lock().unwrap().iter() {
            service.stop();
        }
    }
}

/// The plugin's state from an app, window or webview handle.
pub trait DesktopExt<R: Runtime> {
    fn services(&self) -> tauri::State<'_, Services>;
}

impl<R: Runtime, T: Manager<R>> DesktopExt<R> for T {
    fn services(&self) -> tauri::State<'_, Services> {
        self.state::<Services>()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("symbiote-desktop")
        .invoke_handler(tauri::generate_handler![
            commands::capture_webview,
            commands::service_status,
            commands::service_restart
        ])
        .setup(|app, _api| {
            app.manage(Services::default());
            Ok(())
        })
        .on_event(|app, event| {
            if let RunEvent::Exit = event {
                app.services().stop_all();
            }
        })
        .build()
}
