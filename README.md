# CodeMap Viewer

Understand unfamiliar & AI-generated codebases visually — lazy drill-down, zero spaghetti, offline, no API key.

![CodeMap Viewer preview](docs/preview.png)

## Features

- **Lazy folder tree** — Expands one directory level on click while respecting nested `.gitignore` rules (including `!unignore` negation), skipping noisy directories (`node_modules`, `.git`, `dist`, `build`, `.next`, `__pycache__`, `venv`, `.venv`, `target`, `vendor`), and treating symlinked directories as non-expandable leaves.
- **File symbols & doc comment tooltips** — Queries VS Code's document symbol provider on demand for classes, structs, interfaces, enums, types, constructors, methods, and functions (including Go receiver methods and JS/TS arrow-function constants). Hovering any node displays its kind, signature detail, extracted leading comment/docstring, line number, and jump hint.
- **Outgoing / incoming call hierarchy** — Expands callable symbols lazily using VS Code's call hierarchy provider with an `Outgoing` / `Incoming` toggle in the toolbar and cross-file edge labels.
- **External package badges** — Classifies targets outside the workspace or inside package directories as non-expandable muted badge nodes (`pkg · packageName · symbol`).
- **Cycle protection** — Detects recursion and ancestor cycles and renders them as non-expandable `↻` circular nodes while deduplicating sibling edges.
- **Double-click jump to code** — Double-clicking a file, symbol, internal call, or circular reference opens it side-by-side at the exact line and character without collapsing the node.
- **`Packages` panel** — Toggleable drawer scanning `package.json`, `go.mod` (including `// indirect`), and `requirements.txt` with live search filtering and click-to-find-usages jumping straight to import lines.
- **Offline & theme-aware** — Runs entirely locally using VS Code's built-in language services and CSS theme variables (no external APIs or keys).

## Installation

### From GitHub Releases (`.vsix`)

1. Download the latest `codemap-viewer-*.vsix` asset from the [GitHub Releases](https://github.com/Omar-BEDev/codeMapViewer/releases) page.
2. In VS Code, open the Command Palette (`Ctrl+Shift+P`), run **`Extensions: Install from VSIX...`**, and select the downloaded file.

Or install via CLI:

```bash
code --install-extension codemap-viewer-0.1.0.vsix
```

### Build from source

Requires Node.js and VS Code `^1.90.0`.

```bash
npm install
npm run build
npm test
code --extensionDevelopmentPath="$PWD"
```

On Windows PowerShell:

```powershell
code --extensionDevelopmentPath="$PWD"
```

## Usage

1. Open any project folder in VS Code.
2. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run **`CodeMap Viewer: Open Map`**.
3. Click folders, files, and functions/methods to drill down lazily.
4. Hover nodes to inspect extracted doc comments; double-click to jump to code side-by-side.
5. Use **`Outgoing` / `Incoming`** to switch call direction, **`Packages`** to inspect dependencies, **`Fit View`** to re-center, and **`Reset Canvas`** to start fresh.

## License

Released under the [MIT License](LICENSE).
