//! The language of the owner. Atlas keeps it with its settings, and says it with each answer.
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

static ENGLISH: AtomicBool = AtomicBool::new(false);

pub fn english() -> bool {
    ENGLISH.load(SeqCst)
}
pub fn code() -> &'static str {
    if english() { "en" } else { "fr" }
}
/// Something else than a language that Atlas speaks changes nothing.
pub fn speak(language: &str) {
    if matches!(language, "fr" | "en") {
        ENGLISH.store(language == "en", SeqCst);
    }
}
/// What Windows speaks, as its number: French, and English everywhere else.
pub fn of_the_pc(windows: u16) -> &'static str {
    const FRENCH: u16 = 0x0c;
    if windows & 0x3ff == FRENCH { "fr" } else { "en" }
}

/// The French text, then the English one. Both can hold values: say!("{n} agents travaillent", "{n} agents are working").
macro_rules! say {
    ($french:literal, $english:literal) => {
        if crate::words::english() { format!($english) } else { format!($french) }
    };
}
pub(crate) use say;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn french_speaks_french_and_everyone_else_english() {
        // France, Canada, then the United States, Germany, Morocco in Arabic.
        assert_eq!([0x040c, 0x0c0c, 0x0409, 0x0407, 0x1801].map(of_the_pc), ["fr", "fr", "en", "en", "en"]);
    }
}
