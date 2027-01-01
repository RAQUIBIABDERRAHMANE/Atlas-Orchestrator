//! Starts Atlas, or joins the one that already runs. Stops only what it started.
use std::{
    fs::{self, File},
    io::Write,
    net::{SocketAddr, TcpStream},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::sleep,
    time::{Duration, Instant},
};

use serde_json::Value;

use crate::{
    config::Config,
    words::{self, say},
};

const NO_WINDOW: u32 = 0x0800_0000;
const HOST: &str = "127.0.0.1";

/// Something of Atlas itself, on this PC only.
pub fn get(url: &str, patience: Duration) -> Result<Value, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(patience)).build().into();
    let mut answer = agent.get(url).call().map_err(|e| format!("{url} {e}"))?;
    if let Some(language) = answer.headers().get("x-atlas-language").and_then(|l| l.to_str().ok()) {
        words::speak(language);
    }
    answer.body_mut().read_json().map_err(|e| e.to_string())
}
fn health(port: u16) -> Option<Value> {
    get(&format!("http://{HOST}:{port}/api/health"), Duration::from_secs(3)).ok()
}
fn is_atlas(health: &Option<Value>) -> bool {
    health.as_ref().is_some_and(|h| h["app"] == "atlas")
}
fn taken(port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(2)).is_ok()
}

#[derive(Default)]
struct Programs {
    api: Option<Child>,
    web: Option<Child>,
}

pub struct Engine {
    root: PathBuf,
    config: Config,
    pub logs: PathBuf,
    env: Vec<(String, String)>,
    programs: Mutex<Programs>,
    stopping: AtomicBool,
}

impl Engine {
    pub fn new(root: PathBuf, config: Config, logs: PathBuf, env: Vec<(String, String)>) -> Self {
        Self { root, config, logs, env, programs: Mutex::default(), stopping: AtomicBool::new(false) }
    }
    pub fn base(&self) -> String {
        format!("http://{HOST}:{}", self.config.web_port)
    }
    /// Atlas belongs to this application: closing one stops the other.
    pub fn own(&self) -> bool {
        self.programs.lock().unwrap().api.is_some()
    }
    pub fn pids(&self) -> Vec<u32> {
        let p = self.programs.lock().unwrap();
        p.api.iter().chain(&p.web).map(Child::id).collect()
    }
    /// The website answers, and Atlas behind it.
    pub fn answers(&self) -> bool {
        is_atlas(&health(self.config.api_port)) && is_atlas(&health(self.config.web_port))
    }

    /// Returns once the pages can be shown. Can be called again after a stop: it starts only what is missing.
    /// The error is a reason that the owner can act on.
    pub fn start(self: &Arc<Self>, lost: impl Fn() + Send + 'static) -> Result<(), String> {
        let Config { api_port, web_port, .. } = self.config;
        self.stopping.store(false, Ordering::SeqCst);
        self.clear();
        let (api_runs, web_runs) = {
            let p = self.programs.lock().unwrap();
            (p.api.is_some(), p.web.is_some())
        };
        if !api_runs {
            let found = health(api_port);
            if is_atlas(&found) {
                return self.join();
            }
            if found.is_some_and(|h| h["status"] == "ok") {
                return Err(say!(
                    "Une version plus ancienne d’Atlas est ouverte, sans doute dans un terminal. Ferme-la, puis réessaie.",
                    "An older version of Atlas is open, probably in a terminal. Close it, then try again."
                ));
            }
            for port in if web_runs { vec![api_port] } else { vec![api_port, web_port] } {
                if taken(port) {
                    return Err(say!(
                        "Un autre programme de ton PC utilise l’adresse dont Atlas a besoin (port {port}). Ferme-le, puis réessaie.",
                        "Another program on your PC uses the address that Atlas needs (port {port}). Close it, then try again."
                    ));
                }
            }
        }
        // Both at once: the website does not need Atlas to be ready before it starts.
        if !api_runs {
            let api = self.run("atlas", "api/apps/api/dist/main.js", &[("ATLAS_API_PORT", api_port.to_string()), ("ATLAS_WEB_PORT", web_port.to_string())])?;
            self.programs.lock().unwrap().api = Some(api);
        }
        if !web_runs {
            let web = self.run(
                "site",
                "web.mjs",
                &[("PORT", web_port.to_string()), ("HOSTNAME", HOST.into()), ("NODE_ENV", "production".into()), ("NEXT_TELEMETRY_DISABLED", "1".into())],
            )?;
            self.programs.lock().unwrap().web = Some(web);
        }
        // Opening the data after an update can take a while: a copy of them is made first.
        let end = Instant::now() + Duration::from_secs(180);
        while !self.answers() {
            if self.stopping.load(Ordering::SeqCst) {
                return Err(say!("Atlas se ferme.", "Atlas is closing."));
            }
            if let Some(name) = self.clear() {
                let log = fs::read(self.log(name)).unwrap_or_default();
                let text = String::from_utf8_lossy(&log);
                let lines: Vec<&str> = text.trim().lines().collect();
                self.stop();
                let end = lines[lines.len().saturating_sub(6)..].join("\n");
                return Err(say!("Atlas n’a pas pu démarrer.\n{end}", "Atlas could not start.\n{end}"));
            }
            if Instant::now() > end {
                self.stop();
                return Err(say!("Atlas ne répond pas après 3 minutes.", "Atlas does not answer after 3 minutes."));
            }
            sleep(Duration::from_millis(150));
        }
        let me = self.clone();
        std::thread::spawn(move || {
            while !me.stopping.load(Ordering::SeqCst) {
                if me.clear().is_some() {
                    return lost();
                }
                sleep(Duration::from_millis(500));
            }
        });
        Ok(())
    }

    /// The website of the Atlas that runs may still be starting.
    fn join(&self) -> Result<(), String> {
        let end = Instant::now() + Duration::from_secs(40);
        while !self.answers() {
            if Instant::now() > end {
                return Err(say!(
                    "Atlas est déjà lancé sur ce PC, mais son site ne répond pas. Ferme cet Atlas, puis réessaie.",
                    "Atlas is already running on this PC, but its website does not answer. Close that Atlas, then try again."
                ));
            }
            sleep(Duration::from_millis(500));
        }
        Ok(())
    }

    fn log(&self, name: &str) -> PathBuf {
        self.logs.join(format!("{name}.log"))
    }
    fn run(&self, name: &str, script: &str, env: &[(&str, String)]) -> Result<Child, String> {
        let open = || -> std::io::Result<Child> {
            fs::create_dir_all(&self.logs)?;
            let _ = fs::rename(self.log(name), self.logs.join(format!("{name}.log.old")));
            let log = File::create(self.log(name))?;
            Command::new(self.root.join("node.exe"))
                .arg(script)
                .current_dir(&self.root)
                .env_remove("NODE_OPTIONS")
                .env("NO_COLOR", "1")
                // Its input stays open as long as this application lives. When it closes, Atlas stops by itself.
                .env("ATLAS_PARENT", "1")
                .envs(self.env.iter().cloned())
                .envs(env.iter().map(|(k, v)| (k, v)))
                .stdin(Stdio::piped())
                .stdout(log.try_clone()?)
                .stderr(log)
                .creation_flags(NO_WINDOW)
                .spawn()
        };
        open().map_err(|e| say!("Atlas n’a pas pu démarrer.\n{e}", "Atlas could not start.\n{e}"))
    }

    /// Forgets the programs that are gone, and names one of them.
    fn clear(&self) -> Option<&'static str> {
        let mut p = self.programs.lock().unwrap();
        let mut gone = None;
        let over = |c: &mut Option<Child>| c.as_mut().is_some_and(|c| !matches!(c.try_wait(), Ok(None)));
        if over(&mut p.web) {
            p.web = None;
            gone = Some("site");
        }
        if over(&mut p.api) {
            p.api = None;
            gone = Some("atlas");
        }
        gone
    }

    /// Atlas writes down what it was doing and stops its agents, then goes. An Atlas that was only joined stays.
    pub fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        let Programs { api, web } = std::mem::take(&mut *self.programs.lock().unwrap());
        for (program, patience) in [(api, 30), (web, 5)] {
            let Some(mut child) = program else { continue };
            if let Some(mut input) = child.stdin.take() {
                let _ = input.write_all(b"stop\n");
            }
            let end = Instant::now() + Duration::from_secs(patience);
            while matches!(child.try_wait(), Ok(None)) && Instant::now() < end {
                sleep(Duration::from_millis(50));
            }
            if matches!(child.try_wait(), Ok(None)) {
                let _ = Command::new("taskkill").args(["/pid", &child.id().to_string(), "/t", "/f"]).creation_flags(NO_WINDOW).status();
            }
        }
    }
}
