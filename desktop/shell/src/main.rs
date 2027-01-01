//! Atlas for Windows: a window, an icon near the clock, alerts and an island, around the same Atlas as the website.
#![windows_subsystem = "windows"]
mod alerts;
mod config;
mod engine;
mod live;
mod windows_pc;
mod words;

use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst},
    },
    thread::{sleep, spawn},
    time::{Duration, Instant},
};

use alerts::{Alert, Alerts, Item};
use config::{Bounds, Config, Options};
use engine::Engine;
use live::Live;
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{
    AppHandle, Manager, RunEvent, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent, Wry,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{Color, NewWindowResponse},
};
use windows::Win32::Foundation::RECT;
use words::say;

const LOADING: &str = "http://tauri.localhost/loading.html";
/// The smallest shape of the island, in the same units as its page.
const PILL: (f64, f64) = (220., 48.);
/// The side of its window, which never changes: a page draws late after a change of size, and the island would jump.
const ROOM: f64 = 640.;

struct Icon {
    open: MenuItem<Wry>,
    state: MenuItem<Wry>,
    island: CheckMenuItem<Wry>,
    quit: MenuItem<Wry>,
}
struct Atlas {
    app: AppHandle,
    config: Config,
    engine: Arc<Engine>,
    live: Live,
    alerts: Mutex<Alerts>,
    options: Mutex<Options>,
    options_file: PathBuf,
    /// The pages, kept beside the data of Atlas.
    browser: PathBuf,
    icon: Mutex<Option<Icon>>,
    ready: AtomicBool,
    opening: AtomicBool,
    leaving: AtomicBool,
    asking: AtomicBool,
    looking: AtomicBool,
    full_screen: AtomicBool,
    working: AtomicUsize,
    waiting: AtomicUsize,
    falls: Mutex<Vec<Instant>>,
    /// Only one thread at a time decides if the island shows.
    placing: Mutex<(f64, f64)>,
    /// The trial version keeps its alerts for its test.
    told: Mutex<Vec<(Alert, bool)>>,
    /// It only writes down what would open in the browser.
    sent: Mutex<Vec<String>>,
}
type Me = Arc<Atlas>;

fn escape(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

impl Atlas {
    fn keep(&self, change: impl FnOnce(&mut Options)) {
        let mut options = self.options.lock().unwrap();
        change(&mut options);
        options.write(&self.options_file);
    }
    fn options(&self) -> Options {
        self.options.lock().unwrap().clone()
    }
    fn get(&self, path: &str) -> Result<Value, String> {
        engine::get(&format!("{}/api{path}", self.engine.base()), Duration::from_secs(10))
    }

    // The window

    fn window(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window("main")
    }
    fn inside(&self, url: &Url) -> bool {
        url.origin().ascii_serialization() == self.engine.base()
    }
    /// GitHub, and the files of the chat, open in the browser of the owner.
    fn outside(&self, url: &Url) {
        if !matches!(url.scheme(), "http" | "https") {
            return;
        }
        if self.config.trial { self.sent.lock().unwrap().push(url.to_string()) } else { windows_pc::open(url.as_str()) }
    }
    fn go(&self, url: &str) {
        if let (Some(w), Ok(url)) = (self.window(), url.parse()) {
            let _ = w.navigate(url);
        }
    }
    fn loading(&self, problem: Option<&str>) {
        let start = format!("{LOADING}?lang={}", words::code());
        self.go(&problem.map_or(start.clone(), |p| format!("{start}&problem={}", escape(p))));
    }
    fn show(self: &Me) {
        if let Some(w) = self.window() {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        self.settle();
    }
    fn visit(self: &Me, path: &str) {
        self.show();
        if self.ready.load(SeqCst) && path.starts_with('/') {
            self.go(&format!("{}{path}", self.engine.base()));
        }
    }
    fn remember_place(&self) {
        let Some(w) = self.window() else { return };
        let maximized = w.is_maximized().unwrap_or_default();
        let place = || -> tauri::Result<Bounds> {
            let scale = w.scale_factor()?;
            let (at, size) = (w.outer_position()?.to_logical::<f64>(scale), w.inner_size()?.to_logical::<f64>(scale));
            Ok(Bounds { x: at.x, y: at.y, width: size.width, height: size.height })
        };
        let usual = (!maximized && !w.is_minimized().unwrap_or(true) && !w.is_fullscreen().unwrap_or(true)).then(place).and_then(Result::ok);
        self.keep(|o| {
            o.maximized = maximized;
            o.bounds = usual.or(o.bounds);
        });
    }
    fn close(self: &Me) {
        self.remember_place();
        if let Some(w) = self.window() {
            let _ = w.hide();
        }
        if !self.options().told {
            self.keep(|o| o.told = true);
            self.alert(Alert {
                title: say!("Atlas reste ouvert près de l’horloge", "Atlas stays open near the clock"),
                body: say!(
                    "Les agents continuent. Pour tout arrêter : clic droit sur l’icône d’Atlas, puis « Quitter ».",
                    "The agents go on. To stop everything: right-click the Atlas icon, then “Quit”."
                ),
                path: String::new(),
            });
        }
        self.settle();
    }

    // Atlas itself

    /// Starts or joins Atlas, then shows `path`. One at a time.
    fn open(self: &Me, path: &str) {
        if self.opening.swap(true, SeqCst) {
            return;
        }
        let (me, path) = (self.clone(), path.to_owned());
        spawn(move || {
            me.ready.store(false, SeqCst);
            me.live.stop();
            me.loading(None);
            let done = me.start();
            if !me.leaving.load(SeqCst) {
                match done {
                    Ok(()) => {
                        me.ready.store(true, SeqCst);
                        let (a, b) = (me.clone(), me.clone());
                        me.live.follow(me.engine.base(), move || a.look(), move || b.recover());
                        me.go(&format!("{}{path}", me.engine.base()));
                    }
                    Err(problem) => {
                        me.loading(Some(&problem));
                        me.show();
                    }
                }
            }
            me.opening.store(false, SeqCst);
            me.settle();
            me.draw();
        });
    }
    fn start(self: &Me) -> Result<(), String> {
        let me = self.clone();
        self.engine.start(move || me.recover())
    }
    /// Atlas stopped by itself. It starts again, but not for ever. The page stays where it is and follows by itself.
    fn recover(self: &Me) {
        if self.leaving.load(SeqCst) || self.opening.load(SeqCst) || self.engine.answers() {
            return;
        }
        self.opening.store(true, SeqCst);
        let often = {
            let mut falls = self.falls.lock().unwrap();
            falls.push(Instant::now());
            falls.retain(|at| at.elapsed() < Duration::from_secs(600));
            falls.len() > 3
        };
        let done = if often {
            Err(say!("Atlas s’est arrêté plusieurs fois de suite. Ce qui était écrit est conservé.", "Atlas stopped several times in a row. What was written is kept."))
        } else {
            self.start()
        };
        self.opening.store(false, SeqCst);
        if self.leaving.load(SeqCst) {
            return;
        }
        match done {
            // A page that was asked for in between shows the browser's own error.
            Ok(()) => {
                for w in self.app.webview_windows().values() {
                    let _ = w.eval("if (location.protocol === 'chrome-error:') location.reload()");
                }
            }
            Err(problem) => {
                self.ready.store(false, SeqCst);
                self.live.stop();
                self.loading(Some(&problem));
                self.show();
            }
        }
        self.draw();
    }

    // The island

    /// Shows the island when the window is closed and Atlas runs, and hides it otherwise.
    fn settle(self: &Me) {
        let me = self.clone();
        // A window cannot be made while Windows waits for the answer to an event.
        spawn(move || {
            let size = me.placing.lock().unwrap();
            let closed = !me.window().is_some_and(|w| w.is_visible().unwrap_or(true));
            let wanted = closed && me.options().island && me.ready.load(SeqCst) && !me.leaving.load(SeqCst) && !me.full_screen.load(SeqCst);
            match me.app.get_webview_window("island") {
                Some(w) if wanted && !w.is_visible().unwrap_or(true) => {
                    me.place(&w, *size);
                    let _ = w.show();
                }
                Some(w) if !wanted => drop(w.hide()),
                None if wanted => {
                    if let Err(e) = me.make_island(*size) {
                        eprintln!("{e}");
                    }
                }
                _ => {}
            }
        });
    }
    fn make_island(self: &Me, size: (f64, f64)) -> tauri::Result<()> {
        let me = self.clone();
        let url = format!("{}/island", self.engine.base()).parse().map_err(|_| tauri::Error::WindowNotFound)?;
        let w = self
            .browser(WebviewWindowBuilder::new(&self.app, "island", WebviewUrl::External(url)))
            .title(format!("{} · île", self.config.name))
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false)
            .focusable(false)
            .visible(false)
            .on_navigation(move |url| me.inside(url) && url.path() == "/island")
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .build()?;
        windows_pc::float(w.hwnd()?);
        self.place(&w, size);
        w.show()
    }
    /// At the top of the main screen, in the middle. Only the part around the shape is there for the mouse.
    fn place(&self, w: &WebviewWindow, (width, height): (f64, f64)) {
        let Ok(Some(screen)) = w.primary_monitor() else { return };
        let scale = screen.scale_factor();
        let (at, all) = (screen.position(), screen.size());
        let side = (ROOM * scale).round() as i32;
        let left = ((ROOM - width) / 2. * scale).floor() as i32;
        let seen = RECT { left, top: 0, right: side - left, bottom: (height * scale).ceil() as i32 };
        if let Ok(window) = w.hwnd() {
            windows_pc::place(window, at.x + (all.width as i32 - side) / 2, at.y, side, seen);
        }
    }
    /// Screens change, and films start.
    fn watch_screen(self: &Me) {
        let me = self.clone();
        spawn(move || {
            let mut before = None;
            while !me.leaving.load(SeqCst) {
                sleep(Duration::from_millis(1500));
                let full = windows_pc::full_screen();
                if me.full_screen.swap(full, SeqCst) != full {
                    me.settle();
                }
                let screen = me.app.primary_monitor().ok().flatten().map(|m| (*m.position(), *m.size(), m.scale_factor().to_bits()));
                if screen != before
                    && let Some(w) = me.app.get_webview_window("island")
                {
                    let size = me.placing.lock().unwrap();
                    me.place(&w, *size);
                }
                before = screen;
            }
        });
    }
    fn browser<'a>(&self, w: WebviewWindowBuilder<'a, Wry, AppHandle>) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
        // The trial version stays open to its test. All the windows of one application need the same words here.
        let test = if self.config.trial { " --remote-debugging-port=4691" } else { "" };
        w.data_directory(self.browser.clone())
            .general_autofill_enabled(false)
            .additional_browser_args(&format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection{test}"))
    }

    // Alerts and the icon near the clock

    fn alert(self: &Me, alert: Alert) {
        use tauri_winrt_notification::Toast;
        let (me, path) = (self.clone(), alert.path.clone());
        let shown = Toast::new(&self.config.id)
            .title(&alert.title)
            .text1(&alert.body)
            .on_activated(move |_| {
                me.visit(&path);
                Ok(())
            })
            .show();
        if let Err(e) = &shown {
            eprintln!("{e}");
        }
        if self.config.trial {
            self.told.lock().unwrap().push((alert, shown.is_ok()));
        }
    }
    /// A little later, once Atlas has finished with what it is doing.
    fn look(self: &Me) {
        if self.looking.swap(true, SeqCst) {
            return;
        }
        let me = self.clone();
        spawn(move || {
            sleep(Duration::from_millis(1500));
            me.looking.store(false, SeqCst);
            let (Ok(attention), Ok(work)) = (me.get("/attention"), me.get("/executions?active=true&limit=200")) else { return };
            let items: Vec<Item> = serde_json::from_value(attention).unwrap_or_default();
            let work = work["executions"].as_array().cloned().unwrap_or_default();
            let tasks: Vec<String> = work.iter().filter_map(|e| e["taskId"].as_str().map(Into::into)).collect();
            me.working.store(work.iter().filter(|e| e["status"] != "Queued").count(), SeqCst);
            me.waiting.store(items.len(), SeqCst);
            let news = me.alerts.lock().unwrap().look(&items, &tasks, Instant::now());
            let seen = me.window().is_some_and(|w| w.is_visible().unwrap_or_default() && w.is_focused().unwrap_or_default());
            let island = me.app.get_webview_window("island").is_some_and(|w| w.is_visible().unwrap_or_default());
            // The island says the same things: never twice.
            if me.options().alerts && !seen && !island {
                news.into_iter().for_each(|a| me.alert(a));
            }
            me.draw();
        });
    }
    fn draw(&self) {
        if self.options().language.as_deref() != Some(words::code()) {
            self.keep(|o| o.language = Some(words::code().into()));
        }
        let ready = self.ready.load(SeqCst);
        let agents = match self.working.load(SeqCst) {
            0 => say!("Aucun agent ne travaille", "No agent is working"),
            1 => say!("1 agent travaille", "1 agent is working"),
            n => say!("{n} agents travaillent", "{n} agents are working"),
        };
        let state = if ready { agents } else { say!("Atlas est arrêté", "Atlas is stopped") };
        let mut tip = format!("{} · {state}", self.config.name);
        if let n @ 1.. = self.waiting.load(SeqCst) {
            tip += &say!(" · {n} à traiter", " · {n} to handle");
        }
        if let Some(tray) = self.app.tray_by_id("atlas") {
            let _ = tray.set_tooltip(Some(tip));
        }
        if let Some(icon) = &*self.icon.lock().unwrap() {
            let _ = icon.open.set_text(say!("Ouvrir Atlas", "Open Atlas"));
            let _ = icon.state.set_text(state);
            let _ = icon.island.set_text(say!("Île en haut de l’écran", "Island at the top of the screen"));
            let _ = icon.island.set_checked(self.options().island);
            let _ = icon.quit.set_text(say!("Quitter", "Quit"));
        }
    }

    // Leaving

    fn quit(self: &Me) {
        if self.leaving.load(SeqCst) || self.asking.swap(true, SeqCst) {
            return;
        }
        let me = self.clone();
        spawn(move || {
            let mut sure = true;
            if me.engine.own() && me.ready.load(SeqCst) {
                let busy = me
                    .get("/executions?active=true&limit=200")
                    .ok()
                    .and_then(|x| Some(x["executions"].as_array()?.iter().filter(|e| e["status"] != "Queued").count()))
                    .unwrap_or_default();
                if busy > 0 {
                    let who = if busy > 1 { say!("{busy} agents travaillent.", "{busy} agents are working.") } else { say!("Un agent travaille.", "An agent is working.") };
                    sure = windows_pc::ask(
                        &me.config.name,
                        &say!(
                            "{who} Quitter quand même ?\n\nQuitter les arrête. Ce qu’ils ont déjà écrit est conservé, et tu pourras les relancer.\nPour qu’ils continuent, ferme seulement la fenêtre.",
                            "{who} Quit anyway?\n\nQuitting stops them. What they have already written is kept, and you can run them again.\nTo let them go on, close only the window."
                        ),
                    );
                }
            }
            me.asking.store(false, SeqCst);
            if sure {
                me.leave();
            }
        });
    }
    fn leave(self: &Me) {
        if self.leaving.swap(true, SeqCst) {
            return;
        }
        self.live.stop();
        for w in self.app.webview_windows().values() {
            let _ = w.hide();
        }
        if let Some(tray) = self.app.tray_by_id("atlas") {
            let _ = tray.set_tooltip(Some(format!("{} se ferme…", self.config.name)));
        }
        self.engine.stop();
        self.app.exit(0);
    }

    fn describe(&self) -> Value {
        let o = self.options();
        json!({ "version": self.config.version, "alerts": o.alerts, "island": o.island, "startWithWindows": windows_pc::starts_with_windows(&self.config.id), "own": self.engine.own() })
    }
}

// What a page may ask. The capabilities say which window has which.

#[tauri::command(async)]
fn options(atlas: State<'_, Me>) -> Value {
    atlas.describe()
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Patch {
    alerts: Option<bool>,
    island: Option<bool>,
    start_with_windows: Option<bool>,
}
#[tauri::command(async)]
fn change(atlas: State<'_, Me>, patch: Patch) -> Result<Value, String> {
    if let Some(wanted) = patch.start_with_windows {
        windows_pc::start_with_windows(&atlas.config.id, wanted).map_err(|e| e.to_string())?;
    }
    atlas.keep(|o| {
        o.alerts = patch.alerts.unwrap_or(o.alerts);
        o.island = patch.island.unwrap_or(o.island);
    });
    atlas.settle();
    atlas.draw();
    Ok(atlas.describe())
}
#[tauri::command(async)]
fn retry(atlas: State<'_, Me>) {
    atlas.falls.lock().unwrap().clear();
    atlas.open("/");
}
#[tauri::command(async)]
fn logs(atlas: State<'_, Me>) {
    windows_pc::open(&atlas.engine.logs.to_string_lossy());
}
#[tauri::command(async)]
fn shortcut(atlas: State<'_, Me>, window: Window, name: &str) {
    match name {
        "close" => atlas.close(),
        "quit" => atlas.quit(),
        "home" => atlas.visit("/"),
        "fullscreen" => drop(window.set_fullscreen(!window.is_fullscreen().unwrap_or_default())),
        _ => {}
    }
}
#[tauri::command(async)]
fn island_size(atlas: State<'_, Me>, window: WebviewWindow, width: f64, height: f64) {
    let wanted = (width.clamp(80., ROOM), height.clamp(24., ROOM));
    let mut size = atlas.placing.lock().unwrap();
    if *size != wanted {
        *size = wanted;
        atlas.place(&window, wanted);
    }
}
#[tauri::command(async)]
fn island_open(atlas: State<'_, Me>, path: &str) {
    atlas.visit(path);
}
/// What the test of the trial version cannot do with a page.
#[tauri::command(async)]
fn trial(atlas: State<'_, Me>, name: &str, value: Option<usize>) -> Result<Value, String> {
    if !atlas.config.trial {
        return Err("Refused".into());
    }
    match name {
        "quit" => atlas.quit(),
        "leave" => {
            let me = atlas.inner().clone();
            spawn(move || me.leave());
        }
        "click" => {
            let path = atlas.told.lock().unwrap().get(value.unwrap_or_default()).map(|(a, _)| a.path.clone());
            atlas.visit(&path.ok_or("no such alert")?);
        }
        _ => {}
    }
    let shown = |label| atlas.app.get_webview_window(label).is_some_and(|w| w.is_visible().unwrap_or_default());
    let alerts: Vec<Value> = atlas.told.lock().unwrap().iter().map(|(a, shown)| json!({ "title": a.title, "body": a.body, "path": a.path, "shown": shown })).collect();
    let icon = atlas.icon.lock().unwrap().as_ref().and_then(|i| i.state.text().ok());
    let place = atlas.app.get_webview_window("island").and_then(|w| {
        let (at, size, screen, seen) = (w.outer_position().ok()?, w.outer_size().ok()?, w.primary_monitor().ok()??, windows_pc::seen(w.hwnd().ok()?));
        Some(json!({
            "window": [at.x, at.y, size.width, size.height], "screen": screen.size().width, "scale": screen.scale_factor(),
            "x": at.x + seen.left, "y": at.y + seen.top, "width": seen.right - seen.left, "height": seen.bottom - seen.top
        }))
    });
    Ok(
        json!({ "sent": *atlas.sent.lock().unwrap(), "place": place, "pid": std::process::id(), "engine": atlas.engine.pids(), "window": shown("main"), "island": shown("island"), "alerts": alerts, "icon": icon }),
    )
}

fn main() {
    let program = std::env::current_exe().expect("the program knows where it is");
    let here = program.parent().expect("a folder").to_path_buf();
    let config = Config::read(&here);
    let has = |flag: &str| std::env::args().any(|a| a == flag);
    if has("--quit") {
        // For the installer: closes the Atlas that is open, as « Quitter » does, and waits. Fails when the owner keeps it open.
        if windows_pc::is_open(&config.id) {
            let _ = std::process::Command::new(&program).arg("--quit-now").status();
            let end = Instant::now() + Duration::from_secs(120);
            while windows_pc::is_open(&config.id) && Instant::now() < end {
                sleep(Duration::from_millis(300));
            }
        }
        std::process::exit(windows_pc::is_open(&config.id).into());
    }
    let hidden = has("--hidden");
    let mut context = tauri::generate_context!();
    context.config_mut().identifier = config.id.clone();
    context.config_mut().product_name = Some(config.name.clone());

    tauri::Builder::default()
        // The Atlas already open is told, and shows itself.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            let Some(atlas) = app.try_state::<Me>() else { return };
            if args.iter().any(|a| a == "--quit-now") { atlas.quit() } else { atlas.show() }
        }))
        .invoke_handler(tauri::generate_handler![options, change, retry, logs, shortcut, island_size, island_open, trial])
        .setup(move |app| {
            if std::env::args().any(|a| a == "--quit-now") {
                app.handle().exit(0);
                return Ok(());
            }
            windows_pc::say_open(&config.id);
            windows_pc::name_alerts(&config.id, &config.name, &here.join("icon.png").to_string_lossy());
            let own = PathBuf::from(std::env::var("LOCALAPPDATA")?).join(&config.name);
            let settings = PathBuf::from(std::env::var("APPDATA")?).join(&config.name);
            let mut env: Vec<(String, String)> = if config.trial {
                [("ATLAS_DB_PATH", own.join("data").join("atlas.sqlite")), ("ATLAS_WORKTREES_PATH", own.join("worktrees"))]
                    .map(|(k, v)| (k.into(), v.to_string_lossy().into_owned()))
                    .to_vec()
            } else {
                vec![]
            };
            let options_file = settings.join("options.json");
            let options = Options::read(&options_file);
            // The choice of the owner comes from Atlas. Before its first answer: the last one it gave, or the usual one.
            let usual = std::env::var("ATLAS_LANGUAGE").unwrap_or_else(|_| config.language.clone());
            words::speak(if usual == "pc" { words::of_the_pc(windows_pc::language()) } else { &usual });
            env.push(("ATLAS_LANGUAGE".into(), words::code().into()));
            words::speak(options.language.as_deref().unwrap_or_default());
            let atlas: Me = Arc::new(Atlas {
                app: app.handle().clone(),
                engine: Arc::new(Engine::new(here.join("engine"), config.clone(), settings.join("logs"), env)),
                live: Live::default(),
                alerts: Mutex::default(),
                options: Mutex::new(options),
                options_file,
                browser: own.join("webview"),
                icon: Mutex::default(),
                ready: false.into(),
                opening: false.into(),
                leaving: false.into(),
                asking: false.into(),
                looking: false.into(),
                full_screen: false.into(),
                working: 0.into(),
                waiting: 0.into(),
                falls: Mutex::default(),
                placing: Mutex::new(PILL),
                told: Mutex::default(),
                sent: Mutex::default(),
                config,
            });
            app.manage(atlas.clone());
            icon(app, &atlas)?;
            window(app, &atlas, hidden)?;
            atlas.watch_screen();
            atlas.open("/");
            Ok(())
        })
        .build(context)
        .expect("Atlas could not open its window")
        .run(|app, event| {
            // Only « Quitter » ends the application.
            if let RunEvent::ExitRequested { code: None, api, .. } = event {
                api.prevent_exit();
                if let Some(atlas) = app.try_state::<Me>() {
                    atlas.settle();
                }
            }
        });
}

fn icon(app: &tauri::App, atlas: &Me) -> tauri::Result<()> {
    let state = MenuItem::with_id(app, "state", say!("Atlas démarre…", "Atlas is starting…"), false, None::<&str>)?;
    let island = CheckMenuItem::with_id(app, "island", say!("Île en haut de l’écran", "Island at the top of the screen"), true, atlas.options().island, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", say!("Ouvrir Atlas", "Open Atlas"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", say!("Quitter", "Quit"), true, None::<&str>)?;
    let line = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(app, &[&open, &line()?, &state, &line()?, &island, &line()?, &quit])?;
    *atlas.icon.lock().unwrap() = Some(Icon { open, state, island, quit });
    let (a, b) = (atlas.clone(), atlas.clone());
    TrayIconBuilder::with_id("atlas")
        .icon(app.default_window_icon().expect("an icon").clone())
        .tooltip(&atlas.config.name)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |_, event| match event.id().as_ref() {
            "open" => a.show(),
            "quit" => a.quit(),
            "island" => {
                a.keep(|o| o.island = !o.island);
                a.settle();
                a.draw();
            }
            _ => {}
        })
        .on_tray_icon_event(move |_, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                b.show();
            }
        })
        .build(app)?;
    Ok(())
}

fn window(app: &tauri::App, atlas: &Me, hidden: bool) -> tauri::Result<()> {
    let options = atlas.options();
    let on_screen = |b: &Bounds| {
        app.available_monitors().unwrap_or_default().iter().any(|m| {
            let (at, size) = (m.position().to_logical::<f64>(m.scale_factor()), m.size().to_logical::<f64>(m.scale_factor()));
            b.x < at.x + size.width - 80. && b.x + b.width > at.x + 80. && b.y >= at.y - 20. && b.y < at.y + size.height - 80.
        })
    };
    let (a, b, c) = (atlas.clone(), atlas.clone(), atlas.clone());
    let mut w = atlas
        .browser(WebviewWindowBuilder::new(app.handle(), "main", WebviewUrl::App("loading.html".into())))
        .title(&atlas.config.name)
        .min_inner_size(420., 480.)
        .background_color(Color(11, 15, 25, 255))
        .initialization_script(include_str!("page.js"))
        // Otherwise the application takes the files that are dropped, and the cards of the Kanban no longer move.
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(true)
        .visible(false)
        .on_navigation(move |url| {
            let ours = a.inside(url) || url.as_str().starts_with(LOADING) || url.scheme() == "about" || url.scheme() == "blob";
            if !ours {
                a.outside(url);
            }
            ours
        })
        .on_new_window(move |url, _| {
            c.outside(&url);
            NewWindowResponse::Deny
        });
    w = match options.bounds.filter(on_screen) {
        Some(b) => w.position(b.x, b.y).inner_size(b.width.max(420.), b.height.max(480.)),
        None => w.inner_size(1440., 900.).center(),
    };
    let w = w.maximized(options.maximized).build()?;
    w.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event
            && !b.leaving.load(SeqCst)
        {
            api.prevent_close();
            b.close();
        }
    });
    // Started with Windows: only the icon near the clock, and the island.
    if !hidden {
        w.show()?;
        w.set_focus()?;
    }
    Ok(())
}
