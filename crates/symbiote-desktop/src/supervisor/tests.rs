//! The supervisor against stand-in services: `/bin/sh` scripts and a health endpoint in the test process.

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
    assert!(supervisor.status().pid.is_some());
    assert_eq!(supervisor.status().protocol, PROTOCOL);
    supervisor.restart().unwrap();
    assert_eq!(supervisor.status().state, "running");
    supervisor.stop();
    assert_eq!(supervisor.status().state, "stopped");
    assert!(supervisor.status().pid.is_none());
}

#[test]
fn attaches_to_an_existing_instance() {
    let supervisor = service("echo '{\"url\":\"http://127.0.0.1:9/\",\"existing\":true}'".into());
    assert!(supervisor.start().unwrap().existing);
    assert_eq!(supervisor.status().state, "attached");
}

#[test]
fn stops_a_service_that_never_answers_its_health_path() {
    let pid_file =
        std::env::temp_dir().join(format!("symbiote-desktop-unhealthy-{}", std::process::id()));
    let mut config = config(format!(
        "echo $$ > {}; echo '{{\"url\":\"http://127.0.0.1:9/\"}}'; exec sleep 30",
        pid_file.display()
    ));
    config.startup_timeout = Duration::from_millis(500);
    let supervisor = Supervisor::new(config);
    assert!(supervisor.start().is_err());
    let pid = std::fs::read_to_string(&pid_file)
        .unwrap()
        .trim()
        .to_string();
    let _ = std::fs::remove_file(&pid_file);
    let alive = Command::new("kill")
        .args(["-0", &pid])
        .stderr(Stdio::null())
        .status()
        .unwrap()
        .success();
    assert!(!alive, "process {pid} was left running");
    assert_eq!(supervisor.status().state, "failed");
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
            ..Default::default()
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
            health_watch: Some(HealthWatch {
                interval: Duration::from_millis(100),
                failures: 2,
            }),
            ..Default::default()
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
        assert!(
            Instant::now() < deadline,
            "no restart: {:?}",
            supervisor.status()
        );
        thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(supervisor.status().restarts, 1);
    assert!(supervisor.status().last_error.is_none());
    supervisor.stop();
}

#[test]
fn stops_the_whole_process_group() {
    let port = health_server();
    let pid_file =
        std::env::temp_dir().join(format!("symbiote-desktop-group-{}", std::process::id()));
    let supervisor = Supervisor::with_options(
        config(format!(
            "sleep 30 & echo $! > {}; echo '{{\"url\":\"http://127.0.0.1:{port}/\"}}'; wait",
            pid_file.display()
        )),
        ServiceOptions {
            process_group: true,
            ..Default::default()
        },
    );
    supervisor.start().unwrap();
    let grandchild = std::fs::read_to_string(&pid_file)
        .unwrap()
        .trim()
        .to_string();
    let _ = std::fs::remove_file(&pid_file);
    supervisor.stop();
    let alive = Command::new("kill")
        .args(["-0", &grandchild])
        .stderr(Stdio::null())
        .status()
        .unwrap()
        .success();
    assert!(!alive, "process {grandchild} outlived the service");
}
