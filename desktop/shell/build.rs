/// A page only gets the commands that a capability names for its window.
const COMMANDS: &[&str] = &["options", "change", "retry", "logs", "shortcut", "island_size", "island_open", "trial"];

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS))).unwrap();
}
