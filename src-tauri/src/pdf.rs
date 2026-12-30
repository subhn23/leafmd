use std::path::PathBuf;
use tauri::WebviewWindow;

pub fn preview_path() -> PathBuf {
    std::env::temp_dir().join(format!("leafmd-preview-{}.pdf", std::process::id()))
}

/// Prints the current page to an A4 PDF. `path = None` writes the preview file.
#[tauri::command]
pub async fn export_pdf(
    window: WebviewWindow,
    path: Option<String>,
    landscape: bool,
    margin_mm: f64,
) -> Result<(), String> {
    let path = path.map(PathBuf::from).unwrap_or_else(preview_path);
    print(window, path, landscape, margin_mm)
}

#[cfg(windows)]
fn print(window: WebviewWindow, path: PathBuf, landscape: bool, margin_mm: f64) -> Result<(), String> {
    use std::{sync::mpsc, time::Duration};
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, PrintToPdfCompletedHandler};
    use windows::core::{Interface, HSTRING};

    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    window
        .with_webview(move |webview| {
            let done = tx.clone();
            let result: windows::core::Result<()> = (|| unsafe {
                let core: ICoreWebView2_7 = webview.controller().CoreWebView2()?.cast()?;
                let env: ICoreWebView2Environment6 = webview.environment().cast()?;
                let settings = env.CreatePrintSettings()?;
                settings.SetOrientation(if landscape {
                    COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE
                } else {
                    COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT
                })?;
                settings.SetPageWidth(210.0 / 25.4)?;
                settings.SetPageHeight(297.0 / 25.4)?;
                let margin = margin_mm / 25.4;
                settings.SetMarginTop(margin)?;
                settings.SetMarginBottom(margin)?;
                settings.SetMarginLeft(margin)?;
                settings.SetMarginRight(margin)?;
                settings.SetShouldPrintBackgrounds(true)?;
                settings.SetShouldPrintHeaderAndFooter(false)?;
                let handler = PrintToPdfCompletedHandler::create(Box::new(move |status, ok| {
                    let _ = done.send(match status {
                        Ok(()) if ok => Ok(()),
                        Ok(()) => Err("Could not write the PDF. Is the file open elsewhere?".into()),
                        Err(e) => Err(e.to_string()),
                    });
                    Ok(())
                }));
                core.PrintToPdf(&HSTRING::from(path.as_path()), &settings, &handler)
            })();
            if let Err(e) = result {
                let _ = tx.send(Err(e.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(120))
        .map_err(|_| "Timed out while creating the PDF".to_string())?
}

#[cfg(not(windows))]
fn print(_: WebviewWindow, _: PathBuf, _: bool, _: f64) -> Result<(), String> {
    Err("PDF export is only available on Windows in this version. Use Print instead.".into())
}
