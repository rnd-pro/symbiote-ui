//! Supervises one local server process. The child reports where it listens as JSON on its first stdout line
//! (`{"url": "...", "existing": false}`); `existing: true` means another instance already serves the same data, the
//! child has exited and the shell only shows that instance. A child that dies is started again with a backoff,
//! until it has crashed too often in a short window. Stopping sends SIGTERM first, so the child can release what it
//! holds, and kills it only when it does not exit. Optionally the service's output goes to a log file, and a service
//! whose health path stops answering is stopped and started again.

use crate::PROTOCOL;
use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct ServiceConfig {
    pub id: String,
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
    pub env: Vec<(String, String)>,
    /// The variable that gives the child this process's id, so it stops when the shell is gone.
    pub parent_pid_env: Option<String>,
    /// A path answered with 200 once the server is up.
    pub health_path: String,
    pub startup_timeout: Duration,
    pub max_restarts: usize,
    pub restart_window: Duration,
}

/// What a service may add to `ServiceConfig`; `Supervisor::new` uses the defaults.
#[derive(Clone, Debug, Default)]
pub struct ServiceOptions {
    /// The service's output after its first line, and its errors, are appended here instead of the shell's own
    /// streams (an app opened from the Finder has none worth reading).
    pub log_file: Option<PathBuf>,
    /// Restart the service when its health path stops answering while the process still runs.
    pub health_watch: Option<HealthWatch>,
}

#[derive(Clone, Debug)]
pub struct HealthWatch {
    pub interval: Duration,
    /// Consecutive unanswered checks before the service is restarted.
    pub failures: usize,
}

/// Where the service listens, as its first stdout line reports it.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Endpoint {
    pub url: String,
    #[serde(default)]
    pub existing: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The plugin's command protocol, checked by the page (`symbiote-ui/desktop`).
    pub protocol: u32,
    pub id: String,
    /// starting, running, attached, restarting, failed or stopped
    pub state: String,
    pub url: Option<String>,
    pub restarts: usize,
    pub last_error: Option<String>,
}

type Listener = Box<dyn Fn(&Status) + Send>;

pub struct Supervisor {
    config: ServiceConfig,
    options: ServiceOptions,
    child: Mutex<Option<Child>>,
    status: Mutex<Status>,
    crashes: Mutex<Vec<Instant>>,
    stopping: AtomicBool,
    /// Counts starts, so a watcher of an earlier start stops after a restart.
    generation: AtomicUsize,
    listeners: Mutex<Vec<Listener>>,
}

impl Supervisor {
    pub fn new(config: ServiceConfig) -> Arc<Self> {
        Self::with_options(config, ServiceOptions::default())
    }

    pub fn with_options(config: ServiceConfig, options: ServiceOptions) -> Arc<Self> {
        let status = Status {
            protocol: PROTOCOL,
            id: config.id.clone(),
            state: "starting".into(),
            url: None,
            restarts: 0,
            last_error: None,
        };
        Arc::new(Self {
            config,
            options,
            child: Mutex::new(None),
            status: Mutex::new(status),
            crashes: Mutex::new(Vec::new()),
            stopping: AtomicBool::new(false),
            generation: AtomicUsize::new(0),
            listeners: Mutex::new(Vec::new()),
        })
    }

    /// Called on every status change (from the supervisor's threads).
    pub fn on_change(&self, listener: impl Fn(&Status) + Send + 'static) {
        self.listeners.lock().unwrap().push(Box::new(listener));
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    fn update(&self, change: impl FnOnce(&mut Status)) {
        let status = {
            let mut status = self.status.lock().unwrap();
            change(&mut status);
            status.clone()
        };
        for listener in self.listeners.lock().unwrap().iter() {
            listener(&status);
        }
    }

    /// Starts the service and waits until it is healthy; then watches it and restarts it when it dies.
    pub fn start(self: &Arc<Self>) -> Result<Endpoint, String> {
        self.stopping.store(false, Ordering::SeqCst);
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let endpoint = self.spawn().map_err(|error| {
            self.update(|status| {
                status.state = "failed".into();
                status.last_error = Some(error.clone());
            });
            error
        })?;
        if !endpoint.existing {
            let supervisor = Arc::clone(self);
            thread::spawn(move || supervisor.watch(generation));
        }
        Ok(endpoint)
    }

    fn spawn(&self) -> Result<Endpoint, String> {
        let config = &self.config;
        let log = self.open_log()?;
        let mut command = Command::new(&config.program);
        command
            .args(&config.args)
            .envs(config.env.iter().cloned())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(match &log {
                Some(file) => Stdio::from(file.try_clone().map_err(|error| error.to_string())?),
                None => Stdio::inherit(),
            });
        if let Some(cwd) = &config.cwd {
            command.current_dir(cwd);
        }
        if let Some(name) = &config.parent_pid_env {
            command.env(name, std::process::id().to_string());
        }
        let mut child = command
            .spawn()
            .map_err(|error| format!("cannot start {}: {error}", config.program.display()))?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let (first_line, received) = mpsc::channel();
        thread::spawn(move || {
            let mut lines = BufReader::new(stdout).lines();
            if let Some(Ok(line)) = lines.next() {
                let _ = first_line.send(line);
            }
            // Later output is passed through to the log file, or to the shell's own output.
            let mut log = log;
            for line in lines.map_while(Result::ok) {
                match log.as_mut() {
                    Some(file) => {
                        let _ = writeln!(file, "{line}");
                    }
                    None => println!("{line}"),
                }
            }
        });
        let line = match received.recv_timeout(config.startup_timeout) {
            Ok(line) => line,
            Err(_) => {
                let _ = child.kill();
                return Err(format!("{} did not report where it listens", config.id));
            }
        };
        let endpoint: Endpoint = serde_json::from_str(&line)
            .map_err(|error| format!("{}: unexpected first line {line:?}: {error}", config.id))?;
        if !endpoint.existing {
            wait_healthy(&endpoint.url, &config.health_path, config.startup_timeout)?;
            *self.child.lock().unwrap() = Some(child);
        }
        self.update(|status| {
            status.state = if endpoint.existing {
                "attached"
            } else {
                "running"
            }
            .into();
            status.url = Some(endpoint.url.clone());
            status.last_error = None;
        });
        Ok(endpoint)
    }

    fn open_log(&self) -> Result<Option<File>, String> {
        let Some(path) = &self.options.log_file else {
            return Ok(None);
        };
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|error| format!("{}: {error}", dir.display()))?;
        }
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map(Some)
            .map_err(|error| format!("{}: {error}", path.display()))
    }

    /// Whether the health path stopped answering often enough in a row to restart the service.
    fn unhealthy(&self, unanswered: &mut usize, last_check: &mut Instant) -> bool {
        let Some(watch) = &self.options.health_watch else {
            return false;
        };
        if last_check.elapsed() < watch.interval {
            return false;
        }
        *last_check = Instant::now();
        let Some(url) = self.status().url else {
            return false;
        };
        if answers(&url, &self.config.health_path) {
            *unanswered = 0;
            return false;
        }
        *unanswered += 1;
        *unanswered >= watch.failures
    }

    fn watch(self: Arc<Self>, generation: usize) {
        let mut unanswered = 0;
        let mut last_check = Instant::now();
        loop {
            thread::sleep(Duration::from_millis(500));
            if self.stopping.load(Ordering::SeqCst)
                || self.generation.load(Ordering::SeqCst) != generation
            {
                return;
            }
            let exited = match self.child.lock().unwrap().as_mut().map(Child::try_wait) {
                Some(Ok(Some(code))) => Some(code.to_string()),
                Some(Err(error)) => Some(error.to_string()),
                _ => None,
            };
            let exited = match exited {
                None if self.unhealthy(&mut unanswered, &mut last_check) => {
                    if let Some(child) = self.child.lock().unwrap().as_mut() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                    Some(format!("{} stopped answering {}", self.config.id, self.config.health_path))
                }
                exited => exited,
            };
            let Some(reason) = exited else { continue };
            unanswered = 0;
            if !self.may_restart() {
                self.update(|status| {
                    status.state = "failed".into();
                    status.last_error =
                        Some(format!("{} keeps stopping ({reason})", self.config.id));
                });
                return;
            }
            self.update(|status| {
                status.state = "restarting".into();
                status.restarts += 1;
                status.last_error = Some(reason.clone());
            });
            thread::sleep(Duration::from_secs(1));
            match self.spawn() {
                Ok(endpoint) if endpoint.existing => return,
                Ok(_) => {}
                Err(error) => self.update(|status| status.last_error = Some(error)),
            }
        }
    }

    fn may_restart(&self) -> bool {
        let mut crashes = self.crashes.lock().unwrap();
        let now = Instant::now();
        crashes.retain(|at| now.duration_since(*at) < self.config.restart_window);
        crashes.push(now);
        crashes.len() <= self.config.max_restarts
    }

    /// Stops the service and starts it again, with a fresh crash count.
    pub fn restart(self: &Arc<Self>) -> Result<Endpoint, String> {
        self.stop();
        self.crashes.lock().unwrap().clear();
        self.update(|status| status.state = "starting".into());
        self.start()
    }

    /// Stops the service: SIGTERM, then a kill after a grace period.
    pub fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        let Some(mut child) = self.child.lock().unwrap().take() else {
            return;
        };
        let _ = Command::new("kill")
            .args(["-TERM", &child.id().to_string()])
            .status();
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            if let Ok(Some(_)) = child.try_wait() {
                self.update(|status| status.state = "stopped".into());
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
        let _ = child.wait();
        self.update(|status| status.state = "stopped".into());
    }
}

/// Whether `GET <url><path>` answers 200 now.
fn answers(url: &str, path: &str) -> bool {
    let host = url.trim_start_matches("http://").trim_end_matches('/');
    let Ok(mut stream) = TcpStream::connect(host) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let request = format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    let mut answer = String::new();
    stream.write_all(request.as_bytes()).is_ok()
        && stream.read_to_string(&mut answer).is_ok()
        && answer.starts_with("HTTP/1.1 200")
}

/// Waits until `GET <url><path>` answers 200.
fn wait_healthy(url: &str, path: &str, timeout: Duration) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if answers(url, path) {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(200));
    }
    Err(format!("{url} did not answer {path}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A health endpoint that answers 200 to every request, as the service's own server would.
    fn health_server() -> u16 {
        switchable_health_server(Arc::new(AtomicBool::new(true)))
    }

    /// A health endpoint that answers 200 while `healthy` is set and drops the connection otherwise.
    fn switchable_health_server(healthy: Arc<AtomicBool>) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            for mut stream in listener.incoming().map_while(Result::ok) {
                let mut buffer = [0u8; 512];
                let _ = std::io::Read::read(&mut stream, &mut buffer);
                if healthy.load(Ordering::SeqCst) {
                    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
                }
            }
        });
        port
    }

    fn config(script: String) -> ServiceConfig {
        ServiceConfig {
            id: "test".into(),
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script],
            cwd: None,
            env: vec![],
            parent_pid_env: Some("TEST_PARENT_PID".into()),
            health_path: "/health".into(),
            startup_timeout: Duration::from_secs(5),
            max_restarts: 2,
            restart_window: Duration::from_secs(60),
        }
    }

    fn service(script: String) -> Arc<Supervisor> {
        Supervisor::new(config(script))
    }

    #[test]
    fn starts_restarts_and_stops_a_service() {
        let port = health_server();
        let supervisor = service(format!(
            "echo '{{\"url\":\"http://127.0.0.1:{port}/\"}}'; exec sleep 30"
        ));
        let endpoint = supervisor.start().unwrap();
        assert!(!endpoint.existing);
        assert_eq!(supervisor.status().state, "running");
        assert_eq!(supervisor.status().protocol, PROTOCOL);
        supervisor.restart().unwrap();
        assert_eq!(supervisor.status().state, "running");
        supervisor.stop();
        assert_eq!(supervisor.status().state, "stopped");
    }

    #[test]
    fn attaches_to_an_existing_instance() {
        let supervisor =
            service("echo '{\"url\":\"http://127.0.0.1:9/\",\"existing\":true}'".into());
        assert!(supervisor.start().unwrap().existing);
        assert_eq!(supervisor.status().state, "attached");
    }

    #[test]
    fn fails_on_an_unexpected_first_line() {
        let supervisor = service("echo starting".into());
        assert!(supervisor.start().is_err());
        assert_eq!(supervisor.status().state, "failed");
    }

    #[test]
    fn writes_the_service_output_to_the_log_file() {
        let port = health_server();
        let dir = std::env::temp_dir().join(format!("symbiote-desktop-log-{}", std::process::id()));
        let log_file = dir.join("service.log");
        let supervisor = Supervisor::with_options(
            config(format!(
                "echo '{{\"url\":\"http://127.0.0.1:{port}/\"}}'; echo later-output; echo an-error >&2; exec sleep 30"
            )),
            ServiceOptions {
                log_file: Some(log_file.clone()),
                health_watch: None,
            },
        );
        supervisor.start().unwrap();
        thread::sleep(Duration::from_millis(300));
        supervisor.stop();
        let log = std::fs::read_to_string(&log_file).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(log.contains("later-output"), "{log}");
        assert!(log.contains("an-error"), "{log}");
        assert!(!log.contains("\"url\""), "{log}");
    }

    #[test]
    fn restarts_a_service_that_stops_answering() {
        let healthy = Arc::new(AtomicBool::new(true));
        let port = switchable_health_server(Arc::clone(&healthy));
        let supervisor = Supervisor::with_options(
            config(format!(
                "echo '{{\"url\":\"http://127.0.0.1:{port}/\"}}'; exec sleep 30"
            )),
            ServiceOptions {
                log_file: None,
                health_watch: Some(HealthWatch {
                    interval: Duration::from_millis(100),
                    failures: 2,
                }),
            },
        );
        let restarting = Arc::new(AtomicBool::new(false));
        let seen = Arc::clone(&restarting);
        let switch = Arc::clone(&healthy);
        supervisor.on_change(move |status| {
            if status.state == "restarting" {
                seen.store(true, Ordering::SeqCst);
                switch.store(true, Ordering::SeqCst);
            }
        });
        supervisor.start().unwrap();
        healthy.store(false, Ordering::SeqCst);
        let deadline = Instant::now() + Duration::from_secs(10);
        while !(restarting.load(Ordering::SeqCst) && supervisor.status().state == "running") {
            assert!(Instant::now() < deadline, "no restart: {:?}", supervisor.status());
            thread::sleep(Duration::from_millis(100));
        }
        assert_eq!(supervisor.status().restarts, 1);
        assert!(supervisor.status().last_error.is_none());
        supervisor.stop();
    }
}
