const COMMANDS: &[&str] = &["capture_webview", "service_status", "service_restart"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
