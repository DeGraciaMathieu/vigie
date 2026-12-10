//! Language of the messages sent back to the interface, chosen in the Settings (English by default).

use std::sync::atomic::{AtomicBool, Ordering};

static FRENCH: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn set_language(language: String) {
    FRENCH.store(language == "fr", Ordering::Relaxed);
}

/// The message in the interface's language.
pub fn tr(fr: &'static str, en: &'static str) -> &'static str {
    if FRENCH.load(Ordering::Relaxed) {
        fr
    } else {
        en
    }
}
