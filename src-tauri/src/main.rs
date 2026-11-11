#![cfg_attr(
  all(not(debug_assertions), target_os = "windows"),
  windows_subsystem = "windows"
)]

#[cfg(target_os = "linux")]
fn clear_stale_webkit_caches() {
  if let Ok(home) = std::env::var("HOME") {
    let data_home = std::env::var("XDG_DATA_HOME")
      .unwrap_or_else(|_| format!("{}/.local/share", home));
    let app_data = std::path::PathBuf::from(data_home).join("com.flownotes.app");
    // Only HTTP/CacheStorage caches. Never delete "storage": recent WebKitGTK keeps
    // localStorage and IndexedDB there, so removing it wiped all notes on every launch.
    for dir in ["CacheStorage", "WebKitCache"] {
      let _ = std::fs::remove_dir_all(app_data.join(dir));
    }
  }
}

fn main() {
  #[cfg(target_os = "linux")]
  clear_stale_webkit_caches();

  tauri::Builder::default()
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
