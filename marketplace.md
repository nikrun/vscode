[![Build and Test](https://github.com/nikrun/vscode/actions/workflows/build.yml/badge.svg)](https://github.com/nikrun/vscode/actions/workflows/build.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](./LICENSE)
[![Website: nikrun.dev](https://img.shields.io/badge/website-nikrun.dev-0b0e14)](https://nikrun.dev)

[nikrun.dev](https://nikrun.dev) · [CLI](https://github.com/nikrun/cli) · [SDKs](https://github.com/nikrun/sdk) · **[VS Code Extension](https://github.com/nikrun/vscode)** · [GitHub Action](https://github.com/nikrun/github-setup) · [Website](https://github.com/nikrun/web) · [Examples](https://github.com/nikrun/examples)

---

**Nikrun — Free Pascal & Object Pascal** (`nikrun.nikrun`) is the official Visual Studio Code extension for **Nikrun**. It gives you live compiler diagnostics, semantic highlighting, inlay hints, RTL code navigation, zero-config `F5` debugging, instant builds, a full Test Explorer with **Continuous Run** and **Code Coverage**, zero-config `nik mcp` registration for VS Code Chat, a dedicated Nikrun sidebar (**Projects**, **Dependencies**, **SDK**), Language Status switchers, and `nik.yaml` validation — without manually configuring compiler, SDK, or source paths.

---

## Quick Start

**Nikrun for VS Code** delegates compilation, analysis, debugging, and testing to the standalone [`nik` CLI](https://nikrun.dev/docs/installation) (**0.6.0 or newer**) installed in user scope (`~/.nikrun` — no administrator or `root` privileges required):

1. **Install the `nik` CLI:**
   - **Windows (PowerShell):**
     ```powershell
     irm https://nikrun.dev/install.ps1 | iex
     ```
   - **Linux & macOS:**
     ```bash
     curl -fsSL https://nikrun.dev/install.sh | bash
     ```
2. **Install a Free Pascal Compiler** (or let **Nikrun for VS Code** prompt to install the pinned Compiler automatically when you open a project):
   ```bash
   nik sdk install 3.2.4
   ```
3. **Open a project** containing `nik.yaml` (at the workspace root or in a subfolder), or run **`Nikrun: Initialize Project (nik init)`** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P` on macOS).

The extension activates automatically whenever a workspace contains `nik.yaml` / `nik.yml` or when you open an Object Pascal file (`.pas`, `.pp`, `.lpr`, `.dpr`, `.inc`).

---

## How It Works

The extension contains no separate Pascal parser, compiler logic, or manifest reader. It delegates everything to the single `nik` CLI binary for the active project and profile: editor intelligence via [`nik lsp`](https://nikrun.dev/docs/reference/cli#lsp), debugging via `nik dap`, builds and tests via [`nik build`](https://nikrun.dev/docs/reference/cli#build) and [`nik test`](https://nikrun.dev/docs/reference/cli#test), AI agent tools via [`nik mcp`](https://nikrun.dev/docs/ai-agents#mcp-server-nik-mcp), and project metadata via [`nik inspect manifest`](https://nikrun.dev/docs/reference/cli#manifest).

Because every feature reads `nik.yaml`, `nik.lock`, and `component.json` through the same `nik` binary, the editor, debugger, Test Explorer, and terminal builds always share the exact same view of units, packages, defines, and SDK components.

---

## Features

### Editing & Code Intelligence

- **Syntax highlighting, folding & file icons:** Dedicated Object Pascal grammar for `.pas`, `.pp`, `.lpr`, `.dpr`, and `.inc` (supporting `&`-escaped identifiers, dotted unit/member names, compiler directives, and attributes), light/dark `:=>` file icons, code folding (`begin`/`end`, `try`/`except`/`finally`, `class`/`record`, `{$REGION}`), auto-closing pairs, and indentation rules.
- **Live compiler diagnostics:** Real `ppc* -Cn` errors, warnings, notes, and hints as you type, including unsaved buffers and Project Check on Save.
- **Code navigation:** `Go to Definition` and `Go to Declaration` across project units, cached packages, and bundled Compiler `source/rtl` and `source/packages` sources, plus Outline, Breadcrumbs, and workspace-wide symbol search.
- **Hover, Completion & Signature Help:** Formatted declarations with PasDoc comments, Free Pascal compiler directive hover (`{$...}` and `(*$...*)`, including short switches like `{$H+}`/`{$R+}`, `{$mode ...}`, and `{$modeswitch ...}`) showing Markdown documentation, current toggle state (`enabled`, `disabled`, or `default`), and the matching `nik.yaml` setting, plus context-aware completion respecting `nik.yaml` defines, mode, mode switches, and include paths.
- **Semantic Highlighting & Diagnostic Tags:** AST-backed LSP 3.17 semantic tokens for namespaces, types, classes, records/structs, interfaces, enums, enum members, generic type parameters, parameters, variables, properties, functions, and methods (with `declaration`, `readonly`, `static`, `deprecated`, and `defaultLibrary` modifiers). Structural keywords (`end` for `record`/`class`/`interface`/`unit`, `of` for `array`/`set`/`file`/`class`, `helper for`, `reference to`, and variant-record `case`/`of`) stay visually distinct from control-flow keywords, while Free Pascal `deprecated` and unused/unreachable diagnostics map to LSP `DiagnosticTag` (strikethrough / faded).
- **Inactive Regions Dimming:** Dims inactive `{$IFDEF}`, `{$IF}`, and `{$ELSE}` blocks resolved for the active `nik.yaml` profile (`nikrun.inactiveRegions.enabled` / `nikrun.inactiveRegions.opacity`).
- **Inlay Hints:** Displays viewport-scoped inline hints for call-site parameter names and `var`/`out`/`constref` pass modes, closing `{$ENDIF}` directives and long procedure, method, control-flow (`if`, `while`, `for`, `case`, `try`, `with`), and `class`/`record` `end;` blocks, enum ordinal values, untyped `const` literal types, and `nik.yaml` compiler/lockfile/local-path status — configured live under `nikrun.inlayHints.*` without restarting `nik lsp`.

<video src="https://nikrun.dev/docs-shots/vscode-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

### `nik.yaml` Authoring & Manifest Sync

- **Live validation:** Checks `program`, `library`, and `package` manifests using the same reader as `nik build` — no third-party YAML extension required. Search-path lists (`unitPaths`, `includePaths`, `libraryPaths`, `objectPaths`, `resourcePaths`, and local or cached dependency `unitPaths` / `includePaths`) are checked segment by segment: missing directories highlight only the first missing path segment as a warning, and entries pointing to a file instead of a directory are reported as errors.
- **Manifest intelligence:** Hover docs with `ppc*` compiler flag mappings and compiler/`nik.lock` status, inline inlay hints for compiler install status, locked dependency versions, and local paths (`nikrun.inlayHints.manifestHints`), context-aware completion (keys, enums, paths, local and online FPC versions, plus the `windows`, `windows.info`, and `windows.manifest` sections across root, `targets`, and `profiles` overlays), Outline, and `Go to Definition` into `.pas` entry files and package manifests.
- **Live sync & package management:** Watches `nik.yaml`, `nik.lock`, and workspace file/directory changes so dependency, flag, and search-path updates take effect immediately without silent background downloads, and preconfigures Explorer file nesting (`nik.lock` under `nik.yaml` when `explorer.fileNesting.enabled` is turned on). Run `Nikrun: Fetch Packages (nik pkg fetch)` or `Nikrun: Update Packages (nik pkg update)` with cancellable VS Code progress notifications backed by `--json-stream`.

### Sidebar

When a workspace contains at least one `nik.yaml` (or `nik.yml`), clicking the **Nikrun** (`:=>`) icon in the Activity Bar opens three sidebar views backed by `nik inspect manifest --recursive --json`, `nik pkg list`, and `nik sdk list`:

- **Projects:** Lists all discovered `nik.yaml` manifests across subfolders and multi-root workspace folders, displaying project kind (`program`, `library`, or `package`), the active project marker, profiles, entry file, and resolved FPC/compiler status — with actions to activate a project, switch profiles, build (`nik build` / `nik build --clean`), and open `nik.yaml`.
- **Dependencies:** Lists direct, transitive, and `test`-scoped dependencies of the active project with resolved versions/commits and cache status, plus actions to fetch (`nik pkg fetch`), update all or individual Git packages (`nik pkg update`), open package directories, and reveal paths in the file explorer.
- **SDK:** Lists installed Free Pascal Compilers alongside Target Units, Cross-Tools, and Sysroots with per-component disk usage and commit-update indicators, plus actions to install (`nik sdk install`), update (`nik sdk update`), uninstall SDK components (`nik sdk uninstall`), and reveal paths in the file explorer.

<video src="https://nikrun.dev/docs-shots/vscode-sidebar-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-sidebar-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

### Debugging

- **Zero-config `F5`:** Press `F5` without a `launch.json` to build the active `nik.yaml` profile (`nik build`) and launch under `nik dap`.
- **Full Pascal debugging:** Source breakpoints (with conditions and hit counts), call stacks, locals and variable expansion (records, classes, static and dynamic arrays, sets, pointers), watch expressions, stepping, and breaking on raised Pascal exceptions.
- **Configurable launches:** Optional `.vscode/launch.json` (`type: "nik"`) with built-in snippets (*Launch Project*, *Launch Executable*), `args`, `cwd`, `env`, `stopOnEntry`, `buildBeforeLaunch`, and console mode (`externalTerminal` or `internalConsole`).
- **macOS note:** Under the LLDB backend, the Debug Console does not capture program stdout or accept stdin; breakpoints, stepping, variables, watches, and exceptions work.

<video src="https://nikrun.dev/docs-shots/vscode-debugging-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-debugging-breakpoint-dark.png" width="100%" autoplay loop muted playsinline controls></video>

#### `launch.json` Configuration

For custom arguments, environment variables, profiles, or console settings, add a `.vscode/launch.json` file (all fields except `type`, `request`, and `name` are optional):

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "nik",
      "request": "launch",
      "name": "Debug MyApp (--verbose)",
      "profile": "debug",
      "manifest": "${workspaceFolder}/nik.yaml",
      "cwd": "${workspaceFolder}",
      "args": ["--verbose", "--port", "8080"],
      "env": {
        "APP_ENV": "dev"
      },
      "stopOnEntry": false,
      "buildBeforeLaunch": true,
      "console": "externalTerminal"
    }
  ]
}
```

| Parameter | Default | Description |
| :--- | :--- | :--- |
| `profile` | Active `nikrun.profile` (`"debug"`) | Named `nik.yaml` profile to build and debug. |
| `manifest` | Active project's `nik.yaml` | Path to `nik.yaml` or a project directory (relative to `${workspaceFolder}` or absolute). |
| `program` | *(resolved from `nik.yaml`)* | Optional path to a compiled executable; when omitted, `nik build` / `nik dap` resolves the binary from `nik.yaml`. |
| `cwd` | `${workspaceFolder}` *(or project dir)* | Working directory of the debugged program. |
| `args` | `[]` | Command-line arguments passed to the debugged program. |
| `env` | `{}` | Additional environment variables passed to the debugged program. |
| `stopOnEntry` | `false` | Pause automatically at the program entry point after launching. |
| `buildBeforeLaunch` | `true` *(unless `program` or `preLaunchTask` is set)* | Run `nik build` automatically before starting the debug session. |
| `console` | `nikrun.dap.console` (`"externalTerminal"`) | `"externalTerminal"` (own terminal window, required for interactive terminal apps) or `"internalConsole"` (VS Code Debug Console). |

### Testing, Continuous Run & Code Coverage

- **Native Test Explorer & Editor Gutter Controls:** Builds the `Unit → Class → Method` tree from `nik test --list --json`, attaches gutter run/debug/coverage controls directly to `unit`, `TTestCase` class, and `published` method lines, and streams results live via `nik test --json-stream` including captured output, build diagnostics, and `heaptrc` leak checks.
- **Expected/Actual Diffs & Call Stacks:** Renders `fpcunit` comparison failures (`AssertEquals`) as native side-by-side **Expected / Actual** diffs in the inline failure peek together with clickable, symbolized Pascal stack frames — both in standard runs and under `nik dap`.
- **Debug Tests:** Debug individual or selected tests directly from the Test Explorer or editor gutter — compiles with `nik test --no-run` and launches under `nik dap` so breakpoints pause in both tests and production code (on macOS, debugged test results do not yet appear in the Test Explorer due to the LLDB output limitation).

<video src="https://nikrun.dev/docs-shots/vscode-testing-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-testing-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

#### Continuous Run (Watch Mode)

Click the **eye icon (*Start Continuous Run*)** in the Test Explorer toolbar — or on any individual unit, `TTestCase` class, or test method — to re-run tests (with or without coverage) automatically in the background whenever you save (`Ctrl+S` / `Cmd+S` on macOS).

<video src="https://nikrun.dev/docs-shots/vscode-continuous-run-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-continuous-run-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

#### Code Coverage & Inline Execution Counts

Run all or selected tests with **Run with Coverage** (`nik test --coverage`) to inspect statement, branch, and declaration percentages in the **Test Coverage** view and Explorer file tree, inline execution counters (`1x`, `16x`) in the editor gutter, and per-test coverage attribution.

<video src="https://nikrun.dev/docs-shots/vscode-coverage-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-coverage-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

See [Testing](https://nikrun.dev/docs/testing) for the test unit convention, `nik.yaml` `test:` overlay, and `--coverage-lcov` CI export.

### Builds & Tasks

- **Instant `Ctrl+Shift+B` (`Cmd+Shift+B` on macOS):** Builds immediately with the active `nik.yaml` profile (`nik build --profile <activeProfile>`) without a task-picker dialog; a custom default build task in `tasks.json` always takes precedence.
- **Duplicate-free *Problems* panel:** Diagnostics come from live editor analysis rather than build task output, so stale or duplicate compiler markers never accumulate.
- **Task provider:** Contributes the `nik` task type (`build` and `test`, with `profile`, `clean`, `coverage`, `manifest`, and `filter` options) alongside `nik-fpc` and `nik-manifest` problem matchers.

### Built-In MCP Server (VS Code Chat)

In workspaces containing `nik.yaml`, `nikrun.nikrun` automatically registers the built-in [`nik mcp`](https://nikrun.dev/docs/ai-agents#mcp-server-nik-mcp) Model Context Protocol server with VS Code Chat (`nikrun.mcp.enabled`, enabled by default) — giving AI coding agents instant, zero-config access to `project_overview`, `manifest_schema`, `inspect_outline`, `inspect_unit`, `lookup_symbol`, and `check_project` for the active project and profile without manual `mcp.json` files.

### Language Status, Profiles & SDK

- **Native `{}` Language Status:** Integrates into VS Code's Language Status menu (shown only when editing Object Pascal files or `nik.yaml`) rather than cluttering the global status bar.
- **Compiler status & updates:** Displays the resolved FPC version, target, and Compiler build for the active profile, prompts to install missing Compilers (`nik sdk install`), and supports commit-aware updates (`nik sdk update`) inside cancellable VS Code progress notifications.
- **Unified profile switching:** Switches between `debug`, `release`, and custom `nik.yaml` profiles for code intelligence, builds, tests, and debugging together, flagging removed or invalid profiles instead of silently replacing them.

<video src="https://nikrun.dev/docs-shots/vscode-profiles-dark.mp4" poster="https://nikrun.dev/docs-shots/vscode-profiles-dark-poster.png" width="100%" autoplay loop muted playsinline controls></video>

### Subfolder Projects & Multi-Root Workspaces

- **Automatic discovery:** Finds every `nik.yaml` / `nik.yml` across subfolders (e.g. `examples/hello/nik.yaml`) and multi-root workspace folders, skipping `.nik`, `.git`, and `node_modules`.
- **Editor-driven active project:** Automatically switches the active project for code intelligence, builds, tests, debugging, and Language Status based on the open file (reloading the workspace context only when crossing project boundaries), with manual override via `Nikrun: Select Project`.

### Security & Diagnostics

- **Workspace Trust & safe CLI resolution:** Disabled in untrusted workspaces (`untrustedWorkspaces: false`); resolves `nik` strictly from `nikrun.cliPath`, `~/.nikrun/bin` (`%NIKRUN_HOME%\bin` / `$NIKRUN_HOME/bin`), or `PATH` — never from inside workspace folders.
- **Resilience & logging:** Automatic recovery if the background analyzer exits unexpectedly, a dedicated output channel, and optional trace/log files (`nikrun.lsp.logFile`, `nikrun.dap.logFile`, `nikrun.trace.server`).

---

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P` on macOS):

| Command | Action |
| :--- | :--- |
| `Nikrun: Initialize Project (nik init)` | Scaffolds `nik.yaml` (`program`, `library`, or `package`) in the open workspace folder. |
| `Nikrun: Open nik.yaml` | Opens the active project's `nik.yaml` manifest. |
| `Nikrun: Select Project` | Switches the active Nikrun project when multiple manifests exist in the workspace. |
| `Nikrun: Select Active Profile` | Switches the active `nik.yaml` profile for `nik lsp`, `nik build`, `nik test`, and `nik dap`. |
| `Nikrun: Install Free Pascal SDK (nik sdk install)` | Installs a prebuilt Free Pascal SDK into `~/.nikrun/sdk` with a cancellable progress notification. |
| `Nikrun: Update Installed SDKs (nik sdk update)` | Updates locally installed SDKs to the newest remote builds with a cancellable progress notification. |
| `Nikrun: Fetch Packages (nik pkg fetch)` | Downloads and verifies all `nik.yaml` dependencies and syncs `nik.lock` with a cancellable progress notification. |
| `Nikrun: Update Packages (nik pkg update)` | Upgrades locked dependencies in `nik.lock` to the newest compatible versions with a cancellable progress notification. |
| `Nikrun: Build Project (nik build)` | Compiles the active project using the active profile. |
| `Nikrun: Clean & Rebuild Project (nik build --clean)` | Cleans the profile's build cache and forces a full rebuild. |
| `Nikrun: Run Tests (nik test)` | Runs all discovered tests with the active profile. |
| `Nikrun: Run Tests with Coverage (nik test --coverage)` | Runs all discovered tests with statement, branch, and declaration coverage and opens the Test Coverage view. |
| `Nikrun: Clean & Run Tests (nik test --clean)` | Cleans the test build cache and runs all tests. |
| `Nikrun: Refresh Tests` | Re-discovers tests for the Test Explorer. |
| `Nikrun: Refresh Sidebar` | Refreshes the `Projects`, `Dependencies`, and `SDK` views in the Nikrun sidebar. |
| `Nikrun: Restart Language Server (nik lsp)` | Restarts the `nik lsp` background process. |
| `Nikrun: Show Language Server Output` | Opens the Nikrun Language Server output channel. |

---

## Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `nikrun.cliPath` | `""` | Explicit path to `nik` (`nik.exe` on Windows). When empty, resolves `~/.nikrun/bin/nik` (`NIKRUN_HOME`) and `PATH` automatically. |
| `nikrun.nikrunHome` | `""` | Overrides `--nikrun-home` / `NIKRUN_HOME` (defaults to `~/.nikrun`). |
| `nikrun.profile` | `"debug"` | Active `nik.yaml` profile passed to `nik lsp`, `nik build`, `nik test`, and `nik dap`. |
| `nikrun.lsp.enabled` | `true` | Enables or disables the `nik lsp` Language Server. |
| `nikrun.lsp.checkProjectOnSave` | `true` | Checks the whole project after each save (see [Project Check on Save](https://nikrun.dev/docs/reference/cli#project-check-on-save)); `false` starts `nik lsp --no-project-check`. |
| `nikrun.lsp.logFile` | `""` | File path passed to `nik lsp --log-file` for JSON-RPC debugging. |
| `nikrun.dap.console` | `"externalTerminal"` | Default console mode when launching under `nik dap` (`"externalTerminal"` or `"internalConsole"`; Debug Tests always use `"internalConsole"`). |
| `nikrun.dap.logFile` | `""` | File path passed to `nik dap --log-file` for Debug Adapter Protocol trace logging. |
| `nikrun.inactiveRegions.enabled` | `true` | Dims inactive conditional compilation blocks (`{$IFDEF}`, `{$IF}`, `{$ELSE}`) resolved by `nik lsp`. |
| `nikrun.inactiveRegions.opacity` | `0.5` | Opacity (`0.1`–`1`) applied to inactive conditional compilation blocks. |
| `nikrun.inlayHints.parameterNames` | `"literals"` | Parameter name inlay hints at Free Pascal call sites (`"none"`, `"literals"`, or `"all"`). |
| `nikrun.inlayHints.parameterPassMode` | `true` | Shows `var`, `out`, and `constref` pass-mode inlay hints at Free Pascal call sites. |
| `nikrun.inlayHints.blockEndings` | `true` | Shows closing inlay hints after `{$ENDIF}` directives and long procedure, method, control-flow (`if`, `while`, `for`, `case`, `try`, `with`), and `class`/`record` `end;` blocks. |
| `nikrun.inlayHints.blockEndingMinLines` | `15` | Minimum line span (`>= 1`) of a procedure, method, control-flow, or type block before an `end;` inlay hint is shown (set to `1` to show hints on all blocks). |
| `nikrun.inlayHints.enumValues` | `true` | Shows inferred ordinal value inlay hints on enumeration members. |
| `nikrun.inlayHints.constTypes` | `true` | Shows inferred literal type inlay hints on untyped `const` declarations. |
| `nikrun.inlayHints.manifestHints` | `true` | Shows SDK install status, `nik.lock` version, and local path inlay hints in `nik.yaml`. |
| `nikrun.test.autoRefresh` | `true` | Automatically refreshes the Test Explorer when project Pascal sources or `nik.yaml` change. |
| `nikrun.mcp.enabled` | `true` | Automatically registers the built-in `nik mcp` Model Context Protocol server with VS Code Chat in Nikrun workspaces (`nik.yaml`). |
| `nikrun.trace.server` | `"off"` | Traces JSON-RPC traffic between VS Code and `nik lsp` (`"off"`, `"messages"`, `"verbose"`). |

---

## License

Copyright (c) 2026 The Nikrun Contributors.

Licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`) — see [LICENSE](./LICENSE).

> **Note on Projects Built with Nikrun:** Using `nik` or **Nikrun for VS Code** to initialize (`nik init`), analyze (`nik lsp`), debug (`nik dap`), test (`nik test`), or compile (`nik build`) your own Free Pascal & Object Pascal applications, libraries, or packages imposes **no** licensing restrictions on your source code or compiled binaries. You remain free to license and distribute your own projects under any open-source or commercial/proprietary terms.
