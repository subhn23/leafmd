#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod icons;
mod pdf;

use base64::{engine::general_purpose::STANDARD, Engine};
use notify::{RecursiveMode, Watcher};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Emitter, State, WebviewWindow};

#[derive(Default)]
struct Watch(Mutex<Option<notify::RecommendedWatcher>>);

#[derive(Default)]
struct FolderWatch(Mutex<Option<notify::RecommendedWatcher>>);

#[derive(serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct LaunchArgs {
    file: Option<String>,
    folder: Option<String>,
    export_pdf: Option<String>,
    landscape: bool,
    theme: Option<String>,
}

fn absolute(p: &str) -> String {
    std::path::absolute(p)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| p.to_string())
}

#[tauri::command]
fn launch_args() -> LaunchArgs {
    let mut out = LaunchArgs::default();
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--export-pdf" => out.export_pdf = args.next().map(|p| absolute(&p)),
            "--landscape" => out.landscape = true,
            "--theme" => out.theme = args.next(),
            _ if !a.starts_with('-') => {
                let path = absolute(&a);
                if Path::new(&path).is_dir() {
                    out.folder = Some(path);
                } else {
                    out.file = Some(path);
                }
            }
            _ => {}
        }
    }
    out
}

fn has_extension(path: &Path, allowed: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| allowed.iter().any(|a| a.eq_ignore_ascii_case(e)))
}

fn read_limited(path: &Path, allowed: &[&str], max: u64) -> Result<Vec<u8>, String> {
    if !has_extension(path, allowed) {
        return Err(format!("Unsupported file type: {}", path.display()));
    }
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > max {
        return Err(format!("File is too large: {}", path.display()));
    }
    std::fs::read(path).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    let bytes = read_limited(
        Path::new(&path),
        &["md", "markdown", "mdown", "mkd", "txt", "json", "jsonc"],
        20 * 1024 * 1024,
    )?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(text.strip_prefix('\u{feff}').unwrap_or(&text).to_string())
}

/// Windows accepts either slash, in any mix, at the start of a UNC path.
fn is_network_path(path: &str) -> bool {
    path.replace('/', "\\").starts_with("\\\\")
}

/// Returns a local image as a data URL, so the webview never needs file access.
#[tauri::command]
fn read_image(doc: String, reference: String) -> Result<String, String> {
    // A network path in a document would send Windows credentials to that server.
    // Relative paths stay allowed, so documents on a file share still work.
    if is_network_path(&reference) {
        return Err("Network image paths are blocked".into());
    }
    let p = Path::new(&doc).parent().ok_or("No parent folder")?.join(&reference);
    let bytes = read_limited(
        &p,
        &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"],
        30 * 1024 * 1024,
    )?;
    let ext = p.extension().unwrap().to_string_lossy().to_lowercase();
    let mime = match ext.as_str() {
        "jpg" => "jpeg",
        "svg" => "svg+xml",
        other => other,
    };
    Ok(format!("data:image/{mime};base64,{}", STANDARD.encode(bytes)))
}

/// Watches the parent folder, because many editors save by replacing the file.
#[tauri::command]
fn watch_file(path: String, window: WebviewWindow, state: State<Watch>) -> Result<(), String> {
    let target = PathBuf::from(&path);
    let dir = target.parent().ok_or("No parent folder")?.to_path_buf();
    let name = target.file_name().ok_or("No file name")?.to_owned();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if !event.kind.is_access() && event.paths.iter().any(|p| p.file_name() == Some(name.as_os_str())) {
            let _ = window.emit("file-changed", ());
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    *state.0.lock().unwrap() = Some(watcher);
    Ok(())
}

#[derive(serde::Serialize)]
struct Font {
    name: String,
    mono: bool,
}

/// Installed font families, for the settings page.
#[tauri::command]
async fn list_fonts() -> Vec<Font> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let mut families = std::collections::BTreeMap::new();
    for face in db.faces() {
        if let Some((name, _)) = face.families.first() {
            *families.entry(name.clone()).or_insert(false) |= face.monospaced;
        }
    }
    families.into_iter().map(|(name, mono)| Font { name, mono }).collect()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
}

/// One level of a folder: subfolders first, then files, ignoring case.
#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let mut out: Vec<DirEntry> = std::fs::read_dir(&path)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .map(|e| DirEntry {
            name: e.file_name().to_string_lossy().into_owned(),
            path: e.path().to_string_lossy().into_owned(),
            is_dir: e.path().is_dir(),
        })
        .filter(|e| e.name != ".git" && e.name != ".DS_Store")
        .collect();
    out.sort_by_cached_key(|e| (!e.is_dir, e.name.to_lowercase()));
    Ok(out)
}

#[tauri::command]
fn is_dir(path: String) -> bool {
    Path::new(&path).is_dir()
}

/// Reports files being added, removed or renamed anywhere under the open folder.
#[tauri::command]
fn watch_folder(path: String, window: WebviewWindow, state: State<FolderWatch>) -> Result<(), String> {
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        use notify::{event::ModifyKind, EventKind};
        let Ok(event) = res else { return };
        if matches!(event.kind, EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_))) {
            let parents: Vec<String> = event
                .paths
                .iter()
                .filter_map(|p| p.parent())
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            let _ = window.emit("folder-changed", parents);
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(Path::new(&path), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    *state.0.lock().unwrap() = Some(watcher);
    Ok(())
}

#[tauri::command]
fn read_pdf_preview() -> Result<tauri::ipc::Response, String> {
    let path = pdf::preview_path();
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    // The preview holds the document's contents, so do not leave it in the temp folder.
    let _ = std::fs::remove_file(&path);
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn exit_app(app: tauri::AppHandle, code: i32, message: Option<String>) {
    if let Some(m) = message {
        eprintln!("{m}");
    }
    app.exit(code);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Watch::default())
        .manage(FolderWatch::default())
        .invoke_handler(tauri::generate_handler![
            launch_args,
            read_text,
            read_image,
            watch_file,
            list_dir,
            list_fonts,
            icons::list_icon_themes,
            icons::read_icon,
            is_dir,
            watch_folder,
            pdf::export_pdf,
            read_pdf_preview,
            exit_app
        ])
        .run(tauri::generate_context!())
        .expect("failed to start LeafMD");
}

#[cfg(test)]
mod tests {
    use super::is_network_path;

    #[test]
    fn blocks_every_slash_mix() {
        for p in [r"\\s\x.png", "//s/x.png", r"/\s\x.png", r"\/s/x.png", r"\\?\UNC\s\x.png"] {
            assert!(is_network_path(p), "{p}");
        }
        for p in ["x.png", "../img/x.png", r"C:\pics\x.png", "/x.png"] {
            assert!(!is_network_path(p), "{p}");
        }
    }
}
