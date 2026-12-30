# LeafMD

A lightweight Markdown viewer with VS Code themes and A4 printing. Built with Tauri 2.

- GitHub-style Markdown, LaTeX math, Mermaid diagrams, images and sanitized raw HTML
- Any script the system has fonts for, including right-to-left text
- Headings, bold, italic, lists and code take their colors from the theme, and you can override each one
- A settings panel for fonts, sizes, page width, colors, printing and file behaviour
- `==highlight==` marks and GitHub alerts (`> [!IMPORTANT]`)
- Text diagrams keep their alignment on screen and shrink to fit the printed page
- Bundled VS Code themes, plus import of `.json` / `.jsonc` theme files (`.tmTheme` is not supported)
- A4 portrait or landscape, with preview, margin presets and page numbers
- Folder explorer that follows changes on disk, with VS Code file icon themes (installed ones are found automatically, or import the theme's `.json` file)
- Reloads when the file changes

## Install

Download the setup file from [Releases](https://github.com/subhn23/leafmd/releases). It is not code-signed, so Windows SmartScreen may warn before it runs.

LeafMD targets Windows. PDF export uses WebView2 and does not work on other platforms yet.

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
| Ctrl+, | Settings |
| Ctrl+K Ctrl+T | Themes |
| Ctrl + / - / 0 | Zoom |

## Build

Needs Node, Rust and the Microsoft C++ build tools.

    npm install
    npm test
    npm run tauri dev
    npm run tauri build

## Fonts and diagrams

Icons in diagrams need a [Nerd Font](https://www.nerdfonts.com/) installed. LeafMD uses one automatically if it finds it, and none is bundled.

## Releasing

Set the same version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, commit, then push a tag such as `v0.2.0`. GitHub Actions builds the installer and publishes the release.

## Security

Markdown files are treated as untrusted: HTML is sanitized, scripts are blocked by a
content security policy, and network image paths are refused. Images at `https:`
addresses are loaded, which tells that server the document was opened.

## Known limits

- Text copied or searched inside an exported PDF can be garbled for Indic scripts, although the pages look right.

## License

MIT. The interface uses [sutra_ui](https://github.com/subhn23/sutra_ui) web components (copied into `src/vendor/`, MIT), IBM Plex (OFL) and Lucide icons (ISC).
