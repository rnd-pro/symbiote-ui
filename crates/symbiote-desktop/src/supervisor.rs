//! Supervises one local server process. The child reports where it listens as JSON on its first stdout line
//! (`{"url": "...", "existing": false}`); `existing: true` means another instance already serves the same data, the
//! child has exited and the shell only shows that instance. A child that dies is started again with a backoff,
//! until it has crashed too often in a short window. Stopping sends SIGTERM first, so the child can release what it
//! holds, and kills it only when it does not exit.

use crate::PROTOCOL;
use serde::{Deserialize, Serialize};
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
        let mut command = Command::new(&config.program);
        command
            .args(&config.args)
            .envs(config.env.iter().cloned())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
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
            // Later output is passed through, so it stays visible in the shell's own log.
            for line in lines.map_while(Result::ok) {
                println!("{line}");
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

    fn watch(self: Arc<Self>, generation: usize) {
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
            let Some(reason) = exited else { continue };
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

/// Waits until `GET <url><path>` answers 200.
fn wait_healthy(url: &str, path: &str, timeout: Duration) -> Result<(), String> {
    let host = url.trim_start_matches("http://").trim_end_matches('/');
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(mut stream) = TcpStream::connect(host) {
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let request =
                format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
            let mut answer = String::new();
            if stream.write_all(request.as_bytes()).is_ok()
                && stream.read_to_string(&mut answer).is_ok()
                && answer.starts_with("HTTP/1.1 200")
            {
                return Ok(());
            }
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
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            for mut stream in listener.incoming().map_while(Result::ok) {
                let mut buffer = [0u8; 512];
                let _ = std::io::Read::read(&mut stream, &mut buffer);
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
            }
        });
        port
    }

    fn service(script: String) -> Arc<Supervisor> {
        Supervisor::new(ServiceConfig {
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
        })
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
}
