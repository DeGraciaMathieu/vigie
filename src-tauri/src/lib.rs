mod git;
mod i18n;
mod metrics;
mod surface;
mod workspace;

use workspace::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            i18n::set_language,
            workspace::launch_args,
            workspace::open_workspace,
            workspace::list_dir,
            workspace::read_file,
            workspace::list_files,
            workspace::search_text,
            git::git_changes,
            git::file_hunks,
            git::base_file,
            metrics::code_review,
            metrics::risk_scores,
            surface::dependency_surface,
        ])
        .run(tauri::generate_context!())
        .expect("impossible de démarrer Vigie");
}
