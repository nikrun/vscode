<p align="left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://nikrun.dev/brand/nikrun-lockup-dark.png">
    <img alt="Nikrun" src="https://nikrun.dev/brand/nikrun-lockup-light.png" height="52">
  </picture>
</p>

# Nikrun for VS Code

[![Build and Test](https://github.com/nikrun/vscode/actions/workflows/build.yml/badge.svg)](https://github.com/nikrun/vscode/actions/workflows/build.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](./LICENSE)
[![Website: nikrun.dev](https://img.shields.io/badge/website-nikrun.dev-0b0e14)](https://nikrun.dev)

> **Official Visual Studio Code extension for zero-config Free Pascal & Object Pascal development powered by `nik lsp`.**

[nikrun.dev](https://nikrun.dev) · [CLI](https://github.com/nikrun/cli) · [SDKs](https://github.com/nikrun/sdk) · **[VS Code Extension](https://github.com/nikrun/vscode)** · [GitHub Action](https://github.com/nikrun/github-setup) · [Website](https://github.com/nikrun/web) · [Examples](https://github.com/nikrun/examples)

---

This repository contains **Nikrun for VS Code** (`nikrun.nikrun`), the official Visual Studio Code extension for **Free Pascal & Object Pascal**. The extension stays thin by delegating language intelligence (`nik lsp`), source-level debugging (`nik dap`), builds (`nik build`), Test Explorer & coverage (`nik test`), AI agent tools (`nik mcp`), and sidebar state directly to the standalone **`nik` CLI** ([`nikrun/cli`](https://github.com/nikrun/cli)).

> **Note:** During VSIX packaging (`build.ps1`), [`marketplace.md`](./marketplace.md) is bundled as the extension's Visual Studio Marketplace overview (`--readme-path marketplace.md`).

---

## Documentation & Installation

For installation instructions, feature guides, `launch.json` / task configuration, commands, and settings, see the public documentation:

- **[VS Code Extension Documentation (`nikrun.dev/docs/vscode`)](https://nikrun.dev/docs/vscode)**
- **[Visual Studio Marketplace (`nikrun.nikrun`)](https://marketplace.visualstudio.com/items?itemName=nikrun.nikrun)**
- **[CLI Installation & Quickstart (`nikrun.dev/docs/quickstart`)](https://nikrun.dev/docs/quickstart)**

---

## Development & Testing

1. Build and install the `nik` CLI from a sibling [`nikrun/cli`](https://github.com/nikrun/cli) checkout into `~/.nikrun/bin`:
   ```powershell
   cd ..\cli
   .\build.ps1 -Profile release -Install -RunTests:$false
   ```
2. Initialize submodules, install extension dependencies, and bundle TypeScript (`dist/extension.js`):
   ```powershell
   cd ..\vscode
   git submodule update --init --recursive
   npm install
   npm run compile
   ```
   Or run the full release packaging & verification pipeline (`.vsix`, CycloneDX SBOM, `release-notes.md`, and `manifest.json` in `.out/`):
   ```powershell
   .\build.ps1
   ```
3. Open this repository (or the parent `nikrun.code-workspace`) in VS Code and press **`F5`** (*Run Nikrun for VS Code Extension*) to launch an Extension Development Host window.
4. Run the Extension Host integration tests (requires `nik` with the Free Pascal 3.3.1 compiler installed, overridable via `NIKRUN_NIK_EXE` and `NIKRUN_TEST_FPC`; set `NIKRUN_VSCODE_EXE` to reuse a local VS Code installation instead of downloading into `.vscode-test`):
   ```powershell
   $env:NIKRUN_VSCODE_EXE = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe"
   npm run integration
   ```
5. To test against an uninstalled `nik` binary from a local `cli` build, set **`nikrun.cliPath`** to `.nik\bin\nik.exe` in your Extension Development Host user settings. The extension resolves `nik` strictly from `nikrun.cliPath`, `~/.nikrun/bin` (`NIKRUN_HOME`), or `PATH` — never from inside opened workspace folders.

---

## License

Copyright (c) 2026 The Nikrun Contributors.

Licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`) — see [LICENSE](./LICENSE) · [Privacy Policy](https://nikrun.dev/docs/reference/privacy).

> **Note on Projects Built with Nikrun:** Using `nik` or **Nikrun for VS Code** to initialize (`nik init`), analyze (`nik lsp`), debug (`nik dap`), test (`nik test`), or compile (`nik build`) your own Free Pascal & Object Pascal applications, libraries, or packages imposes **no** licensing restrictions on your source code or compiled binaries.
