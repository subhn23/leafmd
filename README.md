# LeafMD

A lightweight Markdown viewer with VS Code themes and A4 printing. Built with Tauri 2.

- GitHub-style Markdown, LaTeX math, Mermaid diagrams, images and sanitized raw HTML
- Any script the system has fonts for, including right-to-left text
- Bundled VS Code themes, plus import of `.json` / `.jsonc` theme files (`.tmTheme` is not supported)
- A4 portrait or landscape, with preview, margin presets and page numbers
- Folder explorer that follows changes on disk
- Reloads when the file changes

Version 1 targets Windows. PDF export uses WebView2 and does not work on other platforms yet.

## Use

The installer does not add LeafMD to PATH. Run `leafmd.exe` by its full path, or add its folder to PATH yourself.

    leafmd notes.md
    leafmd notes.md --export-pdf notes.pdf [--landscape] [--theme dracula]

| Shortcut | Action |
|---|---|
| Ctrl+O | Open file |
| Ctrl+K Ctrl+O | Open folder |
| Ctrl+B | Sidebar |
| Ctrl+P | Print panel |
| Ctrl+K Ctrl+T | Themes |
| Ctrl + / - / 0 | Zoom |

## Build

Needs Node, Rust and the Microsoft C++ build tools.

    npm install
    npm test
    npm run tauri dev
    npm run tauri build

## Security

Markdown files are treated as untrusted: HTML is sanitized, scripts are blocked by a
content security policy, and network image paths are refused. Images at `https:`
addresses are loaded, which tells that server the document was opened.

## Known limits

- Text copied or searched inside an exported PDF can be garbled for Indic scripts, although the pages look right.

## License

MIT. The interface uses [sutra_ui](https://github.com/subhn23/sutra_ui) web components (copied into `src/vendor/`, MIT), IBM Plex (OFL) and Lucide icons (ISC).
