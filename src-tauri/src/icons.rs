//! VS Code file icon themes: finding the installed ones and reading their files.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;
use std::{collections::BTreeMap, path::PathBuf};

#[derive(serde::Serialize)]
pub struct IconThemeInfo {
    /// `publisher.name/theme`: stays the same when the extension or editor updates.
    id: String,
    label: String,
    path: String,
}

/// Folders that hold extensions: the user's, and those shipped inside VS Code.
fn extension_roots() -> Vec<PathBuf> {
    let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let mut roots = Vec::new();
    if let Some(home) = var("USERPROFILE").or_else(|| var("HOME")) {
        for editor in [".vscode", ".vscode-insiders", ".cursor"] {
            roots.push(home.join(editor).join("extensions"));
        }
    }
    let installs = [
        var("LOCALAPPDATA").map(|p| p.join("Programs").join("Microsoft VS Code")),
        var("ProgramFiles").map(|p| p.join("Microsoft VS Code")),
    ];
    for install in installs.into_iter().flatten() {
        roots.push(install.join("resources/app/extensions"));
        // Newer installs keep the app in a folder named after the build.
        for entry in std::fs::read_dir(&install).into_iter().flatten().flatten() {
            roots.push(entry.path().join("resources/app/extensions"));
        }
    }
    roots
}

fn read_json(path: PathBuf) -> Option<Value> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

/// "13.0.0" is newer than "9.1.0".
fn version(package: &Value) -> Vec<u64> {
    let text = package["version"].as_str().unwrap_or("");
    text.split(['.', '-', '+']).map_while(|part| part.parse().ok()).collect()
}

/// Every icon theme under the roots, newest version of each.
fn scan(roots: &[PathBuf]) -> Vec<IconThemeInfo> {
    let mut found: BTreeMap<String, (Vec<u64>, IconThemeInfo)> = BTreeMap::new();
    for root in roots {
        for folder in std::fs::read_dir(root).into_iter().flatten().flatten().map(|e| e.path()) {
            let Some(package) = read_json(folder.join("package.json")) else { continue };
            let Some(themes) = package["contributes"]["iconThemes"].as_array() else { continue };
            let names = read_json(folder.join("package.nls.json")).unwrap_or_default();
            let extension = format!(
                "{}.{}",
                package["publisher"].as_str().unwrap_or(""),
                package["name"].as_str().unwrap_or("")
            );
            let version = version(&package);
            for theme in themes {
                let Some(relative) = theme["path"].as_str() else { continue };
                let name = theme["id"].as_str().or(theme["label"].as_str()).unwrap_or("icons");
                let id = format!("{extension}/{name}");
                let mut label = theme["label"].as_str().unwrap_or(name).to_string();
                if let Some(key) = label.strip_prefix('%').and_then(|l| l.strip_suffix('%')) {
                    let text = &names[key];
                    if let Some(found) = text.as_str().or(text["message"].as_str()) {
                        label = found.to_string();
                    }
                }
                let path = folder.join(relative.trim_start_matches("./"));
                if !path.is_file() || found.get(&id).is_some_and(|(v, _)| *v >= version) {
                    continue;
                }
                let path = path.to_string_lossy().replace('/', std::path::MAIN_SEPARATOR_STR);
                found.insert(id.clone(), (version.clone(), IconThemeInfo { id, label, path }));
            }
        }
    }
    let mut themes: Vec<IconThemeInfo> = found.into_values().map(|(_, theme)| theme).collect();
    themes.sort_by_key(|theme| theme.label.to_lowercase());
    themes
}

#[tauri::command]
pub async fn list_icon_themes() -> Vec<IconThemeInfo> {
    scan(&extension_roots())
}

/// An icon or icon font named by a theme file, as a data URL.
#[tauri::command]
pub fn read_icon(theme: String, reference: String) -> Result<String, String> {
    if crate::is_network_path(&reference) {
        return Err("Network icon paths are blocked".into());
    }
    let path = std::path::Path::new(&theme).parent().ok_or("No parent folder")?.join(&reference);
    let bytes = crate::read_limited(&path, &["svg", "png", "gif", "woff", "woff2", "ttf", "otf"], 5 * 1024 * 1024)?;
    let extension = path.extension().unwrap().to_string_lossy().to_lowercase();
    let mime = match extension.as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "gif" => "image/gif",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        _ => "font/ttf",
    };
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newest_version_wins_and_the_id_outlives_updates() {
        let root = std::env::temp_dir().join(format!("leafmd-icons-{}", std::process::id()));
        for version in ["9.1.0", "13.0.0"] {
            let folder = root.join(format!("pub.icons-{version}"));
            std::fs::create_dir_all(&folder).unwrap();
            let package = format!(
                r#"{{"publisher":"pub","name":"icons","version":"{version}","contributes":{{"iconThemes":[{{"id":"t","label":"T","path":"./t.json"}}]}}}}"#
            );
            std::fs::write(folder.join("package.json"), package).unwrap();
            std::fs::write(folder.join("t.json"), "{}").unwrap();
        }
        let roots = [root.clone()];
        let found = scan(&roots);
        assert_eq!((found.len(), found[0].id.as_str()), (1, "pub.icons/t"));
        assert!(found[0].path.contains("icons-13.0.0"));
        std::fs::remove_dir_all(root.join("pub.icons-13.0.0")).unwrap();
        let after = scan(&roots);
        assert_eq!(after[0].id, "pub.icons/t");
        assert!(after[0].path.contains("icons-9.1.0"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
