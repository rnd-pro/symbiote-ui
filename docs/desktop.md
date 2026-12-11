# Desktop shell and local agent connection

An application built on Symbiote UI can run as a local web service that agents on the same machine operate over
MCP, and optionally in its own desktop window. The reusable parts are here; each application keeps its own logic,
configuration, paths, labels and bundle.

## Parts

- `crates/symbiote-desktop` - a Tauri 2 plugin (Rust, not in the npm package). It supervises the application's
  service process (start, health check, restart with a limit, stop on exit; optionally a log file and a restart
  when the health path stops answering), finds programs in the login shell's `PATH` or in a runtime the bundle
  carries, loads JSON settings, keeps the page drawing while its window is covered, and offers the page three
  commands: `capture_webview`, `service_status` and `service_restart`.
- `symbiote-ui/desktop` (browser) - the page's side of those commands. Every call returns `null` in a plain browser,
  so a page works the same with and without the shell.
- `symbiote-ui/desktop/node` (Node) - `watchParentProcess` (stop when the shell is gone), `announceService` and
  `readServices` (discovery files for agents and second launches), `localSecret` (one secret per user in the macOS
  Keychain or a private file).
- `symbiote-ui/mcp/http` (Node) - an MCP endpoint over Streamable HTTP with JSON responses. The application supplies
  its methods and guard; `loopbackRefusal` accepts only loopback hosts, same-origin pages and a bearer token.
- `symbiote-ui/webmcp/relay-server` (Node) and `symbiote-ui/webmcp/relay-client` (browser) - forward an agent's tool
  call from the service to the open page, where the WebMCP registrations live, and carry the service's events to
  the page.

None of the JavaScript parts depends on Tauri or Rust.

## Service contract

The supervised process prints one JSON line on stdout when it listens: `{"url": "http://127.0.0.1:<port>/"}`, or
`{"url": "...", "existing": true}` after finding another instance that already serves the same data (it then exits and
the window shows that instance). It answers `GET <health path>` with 200 once ready, and calls `watchParentProcess`
with the variable named in the service configuration.

## Using the plugin in an application

```toml
# src-tauri/Cargo.toml
symbiote-desktop = { git = "https://github.com/rnd-pro/symbiote-ui", tag = "symbiote-desktop-v0.1.0" }
```

```rust
tauri::Builder::default()
    .plugin(symbiote_desktop::init())
    .setup(|app| {
        let supervisor = Supervisor::new(ServiceConfig { /* the application's command */ });
        app.services().add(supervisor.clone());
        // start it on a thread and navigate the window to its URL
        Ok(())
    })
```

`Supervisor::with_options(config, ServiceOptions { ..Default::default() })` adds, per service:

- `log_file`: the service's output after its first line, and its errors, are appended to this file instead of the
  shell's own streams, which an app opened from the Finder does not show.
- `health_watch: Some(HealthWatch { interval, failures })`: a service whose health path stops answering for
  `failures` checks in a row is stopped and started again, under the same restart limit as a crash.
- `process_group: true`: the service runs in its own process group and stopping it signals the whole group, so
  workers it started stop with it, also when the service itself exits before them (Unix).

## Bundled runtime

An app that should run without its checkout or a Node.js install stages a runtime into its bundle resources
(`"resources": { "runtime": "runtime" }` in `tauri.conf.json`), with Node.js at `runtime/node/bin/node` and the
service's files beside it. `runtime::bundled(app, "<name>")` finds `runtime/<name>` in the bundle, and
`runtime::node(app, configured, path)` picks the configured Node.js, then the bundled one, then the first `node` in
the login shell's `PATH`. Development builds carry no runtime and take the fallbacks. The staging step itself
belongs to the app, since only it knows which files its service needs.

The page is served by the local service, so the capability allows the plugin for that origin only:

```json
{
  "windows": ["main"],
  "remote": { "urls": ["http://127.0.0.1:*"] },
  "permissions": ["core:default", "symbiote-desktop:default"]
}
```

Set `withGlobalTauri` so the page finds `window.__TAURI__`, and `backgroundThrottling: "disabled"` on the window so
agents can operate the page while it is in the background.

## Versioning

The crate is tagged `symbiote-desktop-vX.Y.Z`, independently of the npm versions. 0.2.0 adds `ServiceOptions` and
the `runtime` module; `Supervisor::new` and `ServiceConfig` are unchanged, so 0.1.0 code builds as it is. `service_status` reports a
`protocol` number that `symbiote-ui/desktop` checks, so a page and a shell built from different versions fail
clearly. Platform notes: snapshots and the drawing setting are macOS only for now; the supervisor's stop uses
`kill`, so Windows needs a port.
