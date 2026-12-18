[![Build and Test](https://github.com/nikrun/vscode/actions/workflows/build.yml/badge.svg)](https://github.com/nikrun/vscode/actions/workflows/build.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](./LICENSE)
[![Website: nikrun.dev](https://img.shields.io/badge/website-nikrun.dev-0b0e14)](https://nikrun.dev)

[nikrun.dev](https://nikrun.dev) · [CLI](https://github.com/nikrun/cli) · [SDKs](https://github.com/nikrun/sdk) · **[VS Code Extension](https://github.com/nikrun/vscode)** · [GitHub Action](https://github.com/nikrun/github-setup) · [Website](https://github.com/nikrun/web) · [Examples](https://github.com/nikrun/examples)

---

**Nikrun — Free Pascal & Object Pascal** (`nikrun.nikrun`) turns Visual Studio Code into a modern, zero-config **Free Pascal & Object Pascal** IDE powered by the standalone [`nik` CLI](https://nikrun.dev/docs/installation). Every feature — editor intelligence (`nik lsp`), `F5` debugging (`nik dap`), instant builds (`nik build`), Test Explorer & code coverage (`nik test`), and VS Code Chat tools (`nik mcp`) — reads `nik.yaml` and `nik.lock` directly with zero manual path setup.

---

## Quick Start

1. **Install the `nik` CLI** (`0.6.0` or newer, user scope `~/.nikrun` — no administrator or `root` rights required):
   - **Windows (WinGet or PowerShell):** `winget install Nikrun.Cli` · `irm https://nikrun.dev/install.ps1 | iex`
   - **Linux & macOS:** `curl -fsSL https://nikrun.dev/install.sh | bash`
2. **Install a Free Pascal Compiler** (or let VS Code offer one-click installation when you open a project):
   ```bash
   nik sdk install 3.2.4
   ```
3. **Open a folder containing `nik.yaml`**, or run **`Nikrun: Initialize Project (nik init)`** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).

---

## Highlights

### Code Intelligence & `nik.yaml` Authoring (`nik lsp`)

- Live Free Pascal compiler diagnostics (`ppc* -Cn`) as you type, including unsaved buffers and Project Check on Save.
- `Go to Definition` across project units, cached packages, and bundled Free Pascal RTL & package sources, plus PasDoc & compiler-directive hovers, completion, semantic highlighting, inactive `{$IFDEF}` dimming, and inlay hints.
- First-class `nik.yaml` validation, completion, hover flag mappings, and `nik.lock` status without third-party YAML extensions.

<video src="https://nikrun.dev/docs-shots/vscode-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

### Activity Bar Sidebar & Profile Switching

- Dedicated **Nikrun** sidebar (**Projects**, **Dependencies**, **SDK**) and unobtrusive `{}` Language Status menu to switch active projects and `nik.yaml` profiles (`debug`, `release`, custom), build with `Ctrl+Shift+B` (`Cmd+Shift+B`), fetch/update packages, and install or update Free Pascal SDK components.

<video src="https://nikrun.dev/docs-shots/vscode-sidebar-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-sidebar-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

### Zero-Config `F5` Debugging (`nik dap`)

- Press `F5` without a `launch.json` to build and debug the active profile across Windows, Linux, and macOS — with conditional & hit-count breakpoints, call stacks, structured Pascal variable inspection (records, classes, arrays, sets, pointers), watch expressions, and breaking on raised Pascal exceptions.

<video src="https://nikrun.dev/docs-shots/vscode-debugging-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-debugging-breakpoint-dark.png" width="100%" autoplay loop muted playsinline controls></video>

### Test Explorer, Continuous Run & Code Coverage (`nik test`)

- Native VS Code Test Explorer (`Unit → Class → Method`) with editor gutter controls, side-by-side `AssertEquals` diffs, clickable stack traces, `heaptrc` leak checks, **Debug Tests**, **Continuous Run** watch mode on save, and native **Test Coverage** with inline hit counts and per-test attribution.
- Automatic `nik mcp` registration for VS Code Chat in Nikrun workspaces.

<video src="https://nikrun.dev/docs-shots/vscode-testing-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-testing-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

---

## Documentation & Configuration

Full documentation is maintained at **[nikrun.dev/docs/vscode](https://nikrun.dev/docs/vscode)**:

- [Installation & Activation](https://nikrun.dev/docs/vscode#install)
- [Editing, `nik.yaml` Intelligence & Sidebar](https://nikrun.dev/docs/vscode#features)
- [Debugging & `launch.json` Reference](https://nikrun.dev/docs/vscode#debugging)
- [Test Explorer, Continuous Run & Code Coverage](https://nikrun.dev/docs/vscode#testing)
- [Commands & Settings Reference](https://nikrun.dev/docs/vscode#commands)

---

## License

Copyright (c) 2026 The Nikrun Contributors. Licensed under `GPL-3.0-or-later` — see [LICENSE](./LICENSE). Building your own Free Pascal & Object Pascal projects with Nikrun imposes **no** licensing restrictions on your source code or compiled binaries ([FAQ & Licensing](https://nikrun.dev/docs/reference/faq)).
