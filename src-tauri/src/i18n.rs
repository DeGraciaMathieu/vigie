//! Langue des messages renvoyés à l'interface, choisie dans les Réglages (anglais par défaut).

use std::sync::atomic::{AtomicBool, Ordering};

static FRENCH: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn set_language(language: String) {
    FRENCH.store(language == "fr", Ordering::Relaxed);
}

/// Le message dans la langue de l'interface.
pub fn tr(fr: &'static str, en: &'static str) -> &'static str {
    if FRENCH.load(Ordering::Relaxed) {
        fr
    } else {
        en
    }
}
