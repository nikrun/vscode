# AI Agent Guidelines (`nikrun/vscode`)

**Nikrun** is a zero-config, user-scope toolchain for **Free Pascal & Object Pascal**. This repository (`nikrun/vscode`) contains the official **Nikrun for VS Code** (`nikrun.nikrun`) extension (`src/*.ts`, `syntaxes/`). The `nik` CLI lives in `nikrun/cli`; all repositories are listed at https://github.com/nikrun.

> *(Local multi-repo workspace)* Consult **`../internal-notes/messaging.md`** when present locally for binding terminology, Marketplace copy, and the uniform README blueprint.

---

## Core Engineering Rules

- **Terminology:** Follow the binding rules in `../AGENTS.md` and `../internal-notes/messaging.md` when present locally. In short: **Nikrun** (prose, no backticks) = the ecosystem, `nik` (lowercase, backticks) = the CLI binary; keep technical identifiers (`~/.nikrun`, `NIKRUN_HOME`, `nik.yaml`, `nikrun.nikrun`) in exact lowercase.
- **Thin IDE Client over `nik` CLI:** Keep compiler, manifest, SDK, and semantic analysis logic inside the `nik` CLI (`nik lsp`, `nik build`, `nik sdk --json`, `nik init --json`) so terminal workflows, CI, AI agents, and editors share one deterministic source of truth.
- **No Bundled `nik.yaml` Schema & Dedicated `nik-yaml` Language:** `nik lsp` validates `nik.yaml` and provides its hover and completion from the CLI's own reader. `nik.yaml` and `nik.yml` use the dedicated `nik-yaml` language ID (inheriting built-in `source.yaml` syntax highlighting) so external YAML extensions do not attach via `# yaml-language-server: $schema=...` and duplicate hover, completion, or diagnostics. Do not add a JSON schema or `yamlValidation` contribution.
- **Single-Source Diagnostics:** When `nikrun.lsp.enabled` is active (default), `nik lsp` owns the VS Code Problems panel; task executions must not register competing problem matchers that leave stale duplicate markers.

---

## Build & Verification Commands

Run commands from the repository root:

```powershell
# Initialize shared build-lib submodule (first-time setup)
git submodule update --init --recursive

# Full build, test, CycloneDX SBOM & VSIX package pipeline (outputs to .out/)
.\build.ps1

# Install dependencies & compile/bundle TypeScript to dist/extension.js for F5 debugging
npm install
npm run compile
```
