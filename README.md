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

**Nikrun for VS Code** (`nikrun.vscode`) turns Visual Studio Code into a modern, zero-config **Free Pascal & Object Pascal** IDE. It connects VS Code directly to the standalone **`nik` CLI** ([`nikrun/cli`](https://github.com/nikrun/cli)) and its built-in Language Server (**`nik lsp`**) — eliminating manual compiler path configuration, missing RTL source lookups, and duplicate diagnostic markers.

---

## Features

- **Instant Code Intelligence (`nik lsp`):**
  - Automatically launches `nik lsp --stdio --profile <activeProfile>` with zero path guessing.
  - Real Free Pascal compiler diagnostics (`ppc* -Cn` errors, warnings, notes, hints) live as you type, using 250 ms debouncing and checkout-local unsaved editor overlays mapped to exact source lines & columns, plus LSP `DiagnosticTag` mapping for `deprecated` and unused/unreachable code.
  - Hierarchical `Document Symbols` (Outline & Breadcrumbs), `Workspace Symbols`, `Go to Definition` deep into local packages and bundled Free Pascal `source/rtl` & `source/packages`, PasDoc & compiler-directive `Hover` documentation (`{$...}` / `(*$...*)`, including short switches, `{$mode}`, and `{$modeswitch}`), `Signature Help`, `Completion`, AST-backed `Semantic Tokens` (with `semanticTokenScopes` mapping non-control-flow Pascal keywords to `keyword.other.declaration.pascal`), dimmed inactive conditional compilation blocks (`nikrun.inactiveRegions.*`), and `Inlay Hints` (call-site parameter names & `var`/`out`/`constref` pass modes, `{$ENDIF}`, procedure/method, control-flow (`if`/`while`/`for`/`case`/`try`/`with`), and `class`/`record` `end;` hints, enum ordinal values, and untyped `const` literal types, configurable via `nikrun.inlayHints.*`).
- **Nikrun Activity Bar Sidebar:**
  - Dedicated **Nikrun** Activity Bar container (shown when a workspace contains `nik.yaml` / `nik.yml`) with **Projects**, **Dependencies**, and **SDK** tree views and `Nikrun: Refresh Sidebar`.
  - Switch active projects and profiles, run `nik build` / `nik build --clean`, fetch or update dependencies (`nik pkg fetch`, `nik pkg update`), and install, update, or uninstall SDK components (Compiler, Target Units, Cross-Tools, and Sysroot) directly from the sidebar.
- **Unobtrusive Language Status & Profile Switching:**
  - Integrates cleanly into VS Code's native `{}` Language Status indicator (shown only when editing Object Pascal files or `nik.yaml`) rather than cluttering the global status bar.
  - Shows the Free Pascal version, target and SDK build that `nik build` uses with the active profile, as `nik inspect manifest --json` resolves them from `nik.yaml` (including profile and target overrides), offers to install or update the Free Pascal SDK (`nik sdk install` / `nik sdk update`) via cancellable `--json-stream` progress notifications, and lets you switch between `debug`, `release` and the profiles of `nik.yaml` for both `nik lsp` and `nik build`. A selected profile that `nik.yaml` no longer defines is flagged instead of silently replaced.
- **First-Class `nik.yaml` Authoring:**
  - Native `nik lsp` code intelligence directly inside `nik.yaml` (zero third-party YAML extensions required): attribute `Hover` explanations with exact `ppc*` compiler flag mappings and live SDK/`nik.lock` status, inline inlay hints for compiler install status, `nik.lock` versions, and local paths (`nikrun.inlayHints.manifestHints`), context-aware key/enum/path `Completion` (including the `windows`, `windows.info`, and `windows.manifest` sections), dynamic `toolchain.fpc` version suggestions combining locally installed compilers with cached online `index.json` releases, `Document Symbols` outline, and `Go to Definition` into `.pas` entry files and package manifests — checked by the same manifest reader as `nik build`, so the editor never disagrees with the build. Run `Nikrun: Fetch Packages (nik pkg fetch)` and `Nikrun: Update Packages (nik pkg update)` with live `--json-stream` progress notifications.
- **Instant, Duplicate-Free Builds (`Ctrl+Shift+B`):**
  - Pressing `Ctrl+Shift+B` (`Cmd+Shift+B` on macOS) compiles immediately with the active profile (`nik build --profile <activeProfile>`) with zero extra task-picker dialogs, while delegating *Problems*-panel diagnostics cleanly to `nik lsp` so stale or duplicate markers never accumulate. A default build task of your own (`tasks.json` with `"group": { "kind": "build", "isDefault": true }`) always wins: `Ctrl+Shift+B` then runs it as usual.
- **Zero-Config Debugging (`nik dap`):**
  - Press **`F5`** in any Free Pascal & Object Pascal project — even without a `launch.json` file — to automatically compile the active `nik.yaml` profile (`nik build`) and launch it under the built-in Debug Adapter (`nik dap --stdio`). Launches default to `externalTerminal` (configurable via `nikrun.dap.console` or `console` in `launch.json`).
  - Supports source breakpoints (with conditions and hit counts), call stacks, locals & variable expansion (records, classes, static and dynamic arrays, sets, pointers), watch expressions, stepping, breaking on raised Pascal exceptions (with the exception class and message) across Windows, Linux, and macOS, and debuggee console output on Windows and Linux.
  - **macOS limitation:** the LLDB backend starts the program without standard input and output, so the Debug Console shows no program output there and cannot pass input to the program. Breakpoints, stepping, variables, watches and exceptions work.
- **Tests & Coverage (`nik test`):**
  - Test Explorer integration for Free Pascal & Object Pascal unit tests: Nikrun discovers `*_test.pas` / `*.test.pas` units via `nik test --list --json` (Unit → Class → Method, with editor gutter controls on units, `TTestCase` classes, and test methods) and runs them with `nik test --json-stream` using the active profile — including live results, `AssertEquals` expected/actual diff peeks, clickable symbolized stack traces, captured output, build errors, Continuous Run watch mode, and `heaptrc` leak reports.
  - Native **Test Coverage** (`Run with Coverage` / `nik test --coverage`): populates VS Code's built-in **Test Coverage** view, Explorer file percentages, editor & diff-editor inline gutter overlays with execution counts, statement/branch/procedure declaration breakdowns, and attributable per-test coverage filtering (*Test: Filter Coverage by Test*).
  - Commands `Nikrun: Run Tests (nik test)`, `Nikrun: Clean & Run Tests (nik test --clean)`, `Nikrun: Run Tests with Coverage (nik test --coverage)`, and `Nikrun: Refresh Tests`, plus a `nik` task (`"command": "test"`, optional `coverage` and `filter`) in the `Test` task group. The tree refreshes automatically when Pascal sources of the project (test units and support units such as `*.TestKit.pas`) or `nik.yaml` change (`nikrun.test.autoRefresh`).
  - **Debug Tests** from the Test Explorer: the test runner is built with `nik test --no-run` and started under `nik dap` with only the selected tests, so breakpoints in tests and in the code they test stop the run; the results of the debugged tests appear in the Test Explorer (not yet on macOS, where the runner output does not reach the debugger).
- **AI & MCP Integration (`nik mcp`):**
  - Automatically registers the built-in `nik mcp` Model Context Protocol server (`nikrun.mcp.enabled`) with VS Code Chat in Nikrun workspaces (`nik.yaml`), exposing manifest, unit, symbol, and compiler-check tools to coding agents alongside VS Code's native test & coverage agent workflows.
- **Projects in Subfolders & Multi-Root Workspaces:**
  - Nikrun finds every `nik.yaml` (or `nik.yml`) in the workspace, also in subfolders (`example/hello/nik.yaml`) and in any folder of a multi-root workspace; manifests below `.nik`, `node_modules` and `.git` are skipped. One of them is the active project: the one nearest above the file in the active editor, else the last active one, else the shallowest (a folder root, the first folder first).
  - `nik lsp`, `Ctrl+Shift+B`, the `nik` tasks, the Test Explorer and the Language Status all work on the active project and run `nik` in its directory. Switching to a file of another project switches the project and restarts `nik lsp`; switching between files of the same project does not. With several projects, **`Nikrun: Select Project`** (also in the Language Status) picks one; a `nik` task with its own `manifest` keeps running in its workspace folder.
- **Modern Object Pascal Syntax:**
  - Dedicated TextMate grammar and language configuration for `.pas`, `.pp`, `.lpr`, `.dpr`, and `.inc` files — supporting `&`-escaped identifiers, dotted unit/member names, structured compiler directives, and attributes.

---

## Quick Start

1. **Install the `nik` CLI** (version 0.6.0 or newer, which provides `nik inspect manifest`) in user scope (`~/.nikrun` — no administrator or root rights required). The extension finds it there or on `PATH`; set `nikrun.cliPath` to use another `nik` binary. Running the install command again updates an older `nik`; with a `nik` that is too old, the Language Status says so:
   - **Windows (PowerShell):** `irm https://nikrun.dev/install.ps1 | iex`
   - **Linux & macOS:** `curl -fsSL https://nikrun.dev/install.sh | bash`
2. **Install a Free Pascal SDK** (or let **Nikrun for VS Code** prompt to install the pinned SDK automatically when opening a project):
   ```bash
   nik sdk install 3.2.4
   ```
3. **Open any folder containing `nik.yaml`**, at its root or in a subfolder (or run **`Nikrun: Initialize Project`** from the VS Code Command Palette).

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
4. Run the Extension Host tests: they start a real VS Code with its own user data on a generated workspace (two projects, a user `tasks.json`) and check activation, commands, the `nik` tasks, `Ctrl+Shift+B` and the diagnostics of `nik lsp`. They build with the `nik` on `PATH` (or `NIKRUN_NIK_EXE`), which needs the Free Pascal 3.3.1 compiler (`NIKRUN_TEST_FPC` picks another version). `NIKRUN_VSCODE_EXE` runs an installed VS Code instead of downloading one into `.vscode-test`:
   ```powershell
   $env:NIKRUN_VSCODE_EXE = "$env:LOCALAPPDATAProgramsMicrosoft VS CodeCode.exe"
   npm run integration
   ```
5. To try the extension with a `nik` you built yourself without `-Install`, set **`nikrun.cliPath`** to the absolute path of that binary (`.nik\bin\nik.exe` in your `cli` checkout) in the user settings of the Extension Development Host. Without it the extension uses `bin/nik` in the Nikrun home (`nikrun.nikrunHome`, `NIKRUN_HOME` or `~/.nikrun`) and then `PATH`; it never runs a `nik` binary found in the opened workspace folders.

---

## License

Copyright (c) 2026 The Nikrun Contributors.

Licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`) — see [LICENSE](./LICENSE).

> **Note on Projects Built with Nikrun:** Using `nik` or **Nikrun for VS Code** to initialize (`nik init`), analyze (`nik lsp`), or compile (`nik build`) your own Free Pascal & Object Pascal applications, libraries, or packages imposes **no** licensing restrictions on your source code or compiled binaries. You remain free to license and distribute your own projects under any open-source or commercial/proprietary terms.
