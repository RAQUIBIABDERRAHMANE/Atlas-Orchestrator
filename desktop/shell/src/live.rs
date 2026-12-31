//! The application's own line to Atlas. While it is there, Atlas knows that somebody still follows, even with the window closed.
use std::{
    io::Read,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    thread::{sleep, spawn},
    time::{Duration, Instant},
};

const PATIENCE: Duration = Duration::from_secs(8);

/// Follows one Atlas at a time: following again lets go of the line before.
#[derive(Clone, Default)]
pub struct Live(Arc<AtomicU64>);
impl Live {
    pub fn stop(&self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
    /// Calls `changed` at each piece of news, and once connected; `down` when nothing answers for a while.
    pub fn follow(&self, base: String, changed: impl Fn() + Send + 'static, down: impl Fn() + Send + 'static) {
        let turn = self.0.fetch_add(1, Ordering::SeqCst) + 1;
        let current = self.0.clone();
        spawn(move || {
            let mine = || current.load(Ordering::SeqCst) == turn;
            let agent: ureq::Agent =
                ureq::Agent::config_builder().timeout_connect(Some(Duration::from_secs(5))).timeout_recv_response(Some(Duration::from_secs(10))).build().into();
            let mut since = Instant::now();
            while mine() {
                if let Ok(answer) = agent.get(format!("{base}/api/live")).call() {
                    changed();
                    let (_, body) = answer.into_parts();
                    let mut reader = body.into_reader();
                    let (mut part, mut text) = ([0u8; 4096], Vec::new());
                    while let Ok(n @ 1..) = reader.read(&mut part) {
                        if !mine() {
                            return;
                        }
                        since = Instant::now();
                        text.extend_from_slice(&part[..n]);
                        let mut news = false;
                        while let Some(end) = text.windows(2).position(|w| w == b"\n\n") {
                            news |= String::from_utf8_lossy(&text[..end]).contains("event: change");
                            text.drain(..end + 2);
                        }
                        if news {
                            changed();
                        }
                    }
                }
                if mine() && since.elapsed() > PATIENCE {
                    since = Instant::now();
                    down();
                }
                sleep(Duration::from_secs(1));
            }
        });
    }
}
