const assert = require('assert');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');

const jsonAssets = [
  'package.json',
  'language-configuration.json',
  'manifest-language-configuration.json',
  'syntaxes/objectpascal.tmLanguage.json',
  'syntaxes/nik-yaml.tmLanguage.json'
];

for (const rel of jsonAssets) {
  const full = path.join(rootDir, rel);
  assert.ok(fs.existsSync(full), `Missing extension asset: ${rel}`);
  const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
  assert.ok(parsed && typeof parsed === 'object', `Invalid JSON object in: ${rel}`);
  console.log(`[PASS] Parsed ${rel}`);
}

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
assert.strictEqual(pkg.publisher, 'nikrun', 'package.json publisher must be nikrun');
assert.strictEqual(pkg.name, 'nikrun', 'package.json name must be nikrun (extension ID nikrun.nikrun)');
assert.strictEqual(pkg.main, './dist/extension.js', 'package.json main must point to ./dist/extension.js');
assert.strictEqual(pkg.icon, 'images/icon.png', 'package.json icon must point to images/icon.png');

const iconIdPattern = /^[a-z0-9]+(-[a-z0-9]+)+$/;
for (const iconId of Object.keys(pkg.contributes?.icons ?? {})) {
  assert.ok(
    iconIdPattern.test(iconId),
    `Invalid contributes.icons key '${iconId}': VS Code requires at least two segments (component-iconname)`
  );
}

const declaredCommands = new Set((pkg.contributes?.commands ?? []).map((c) => c.command));
for (const kb of pkg.contributes?.keybindings ?? []) {
  assert.ok(
    declaredCommands.has(kb.command),
    `Keybinding '${kb.key}' references undeclared command '${kb.command}'`
  );
}

// Every `nikrun.*` command the sources register or invoke (`registerCommand`, `executeCommand`,
// `command:` of status items) must be contributed, and every contributed one registered: an
// undeclared command has no title in the Command Palette and is missing from Keyboard Shortcuts.
const commandRefPattern = /(registerCommand\(|executeCommand\(|command:)\s*'(nikrun\.[A-Za-z]+)'/g;
const registeredCommands = new Set();
for (const file of fs.readdirSync(path.join(rootDir, 'src'))) {
  if (!file.endsWith('.ts') || file.endsWith('.test.ts')) {
    continue;
  }
  const source = fs.readFileSync(path.join(rootDir, 'src', file), 'utf8');
  for (const match of source.matchAll(commandRefPattern)) {
    assert.ok(declaredCommands.has(match[2]), `src/${file} uses command '${match[2]}', which package.json does not contribute`);
    if (match[1] === 'registerCommand(') {
      registeredCommands.add(match[2]);
    }
  }
}
for (const cmd of declaredCommands) {
  assert.ok(registeredCommands.has(cmd), `Contributed command '${cmd}' is never registered in src/`);
}
for (const entry of pkg.contributes?.menus?.commandPalette ?? []) {
  assert.ok(declaredCommands.has(entry.command), `commandPalette entry references undeclared command '${entry.command}'`);
  assert.ok(typeof entry.when === 'string' && entry.when.length > 0, `commandPalette entry '${entry.command}' needs a when clause`);
}
for (const menuKey of ['view/title', 'view/item/context']) {
  for (const entry of pkg.contributes?.menus?.[menuKey] ?? []) {
    assert.ok(declaredCommands.has(entry.command), `${menuKey} entry references undeclared command '${entry.command}'`);
    assert.ok(typeof entry.when === 'string' && entry.when.length > 0, `${menuKey} entry '${entry.command}' needs a when clause`);
  }
}
console.log('[PASS] Verified contributed commands match the sources');

// Verify Activity Bar container and Nikrun views
const activityContainers = pkg.contributes?.viewsContainers?.activitybar ?? [];
const nikrunContainer = activityContainers.find((c) => c.id === 'nikrun');
assert.ok(nikrunContainer, "package.json contributes.viewsContainers.activitybar must declare 'nikrun'");
assert.ok(
  typeof nikrunContainer.icon === 'string' && fs.existsSync(path.join(rootDir, nikrunContainer.icon)),
  `Activity bar container 'nikrun' icon must exist: ${nikrunContainer.icon}`
);
const nikrunViews = pkg.contributes?.views?.nikrun ?? [];
assert.deepStrictEqual(
  nikrunViews.map((v) => v.id),
  ['nikrun.projectsView', 'nikrun.dependenciesView', 'nikrun.sdkView'],
  'package.json contributes.views.nikrun must declare projectsView, dependenciesView and sdkView'
);
for (const view of nikrunViews) {
  assert.strictEqual(view.when, 'nikrun.hasManifest', `View '${view.id}' must be gated by nikrun.hasManifest`);
}
console.log('[PASS] Verified Nikrun Activity Bar container and sidebar views');

// Every `nikrun.*` context key a when clause tests must be set somewhere in src/, or the command or
// key binding would stay hidden for good.
const setContextPattern = /executeCommand\(\s*'setContext',\s*'(nikrun\.[A-Za-z]+)'/g;
const setContextKeys = new Set();
for (const file of fs.readdirSync(path.join(rootDir, 'src'))) {
  if (file.endsWith('.ts') && !file.endsWith('.test.ts')) {
    for (const match of fs.readFileSync(path.join(rootDir, 'src', file), 'utf8').matchAll(setContextPattern)) {
      setContextKeys.add(match[1]);
    }
  }
}
const whenClauses = [
  ...(pkg.contributes?.menus?.commandPalette ?? []).map((entry) => entry.when),
  ...(pkg.contributes?.menus?.['view/title'] ?? []).map((entry) => entry.when),
  ...(pkg.contributes?.menus?.['view/item/context'] ?? []).map((entry) => entry.when),
  ...nikrunViews.map((view) => view.when),
  ...(pkg.contributes?.keybindings ?? []).map((kb) => kb.when)
];
for (const when of whenClauses) {
  const withoutViewFilters = (when ?? '').replace(/\b(?:view|viewItem)\s*(?:==|!=|=~)\s*(?:\/[^/]+\/[a-z]*|\S+)/g, '');
  for (const key of withoutViewFilters.match(/nikrun\.[A-Za-z]+/g) ?? []) {
    assert.ok(setContextKeys.has(key), `when clause '${when}' tests context key '${key}', which src/ never sets`);
  }
}
console.log('[PASS] Verified when clauses test context keys the sources set');

// The extension activates on the manifests it then looks for as projects: one
// `workspaceContains:**/<name>` event per manifest name `nik` reads, and no other.
const projectRoot = require(path.join(rootDir, 'out', 'projectRoot.js'));
const containsEvents = (pkg.activationEvents ?? []).filter((e) => e.startsWith('workspaceContains:'));
assert.deepStrictEqual(
  containsEvents,
  projectRoot.ManifestFileNames.map((name) => `workspaceContains:**/${name}`),
  'workspaceContains activation events must match the manifest names of projectRoot.ts'
);
assert.strictEqual(
  projectRoot.ManifestGlob,
  `**/{${projectRoot.ManifestFileNames.join(',')}}`,
  'ManifestGlob must search every manifest name'
);
console.log('[PASS] Verified activation events match the project manifest search');

// Ctrl+Shift+B must reach the command that yields to the user's own default build task; binding
// `nik build` directly would override a default build task configured in tasks.json.
const buildKeys = (pkg.contributes?.keybindings ?? []).filter((kb) => kb.key === 'ctrl+shift+b');
assert.deepStrictEqual(
  buildKeys.map((kb) => kb.command),
  ['nikrun.runBuildTask'],
  'ctrl+shift+b must be bound to nikrun.runBuildTask only'
);
console.log('[PASS] Verified Ctrl+Shift+B leaves the default build task to the user');

// One Node.js line for local work and CI: .nvmrc names the major version, the build action reads it,
// and the Node.js typings follow it. The extension itself runs in the Node.js of the VS Code extension host.
const nodeMajor = fs.readFileSync(path.join(rootDir, '.nvmrc'), 'utf8').trim();
assert.match(nodeMajor, /^\d+$/, '.nvmrc must hold a major version only');
const buildAction = fs.readFileSync(path.join(rootDir, '.github', 'actions', 'build', 'action.yml'), 'utf8');
assert.match(buildAction, /node-version-file: \$\{\{ inputs\.working-directory \}\}\/\.nvmrc/, 'the build action must take Node.js from .nvmrc');
assert.doesNotMatch(buildAction, /node-version:/, 'the build action must not pin its own Node.js version');
assert.strictEqual(pkg.devDependencies?.['@types/node']?.replace(/^\^/, '').split('.')[0], nodeMajor,
  '@types/node must follow the Node.js major version in .nvmrc');
console.log(`[PASS] Verified Node.js ${nodeMajor} in .nvmrc, the build action and @types/node`);

// Settings that name a program or file the extension runs or writes must not come from an
// untrusted workspace: they are machine-overridable, the extension does not run in Restricted Mode,
// and they stay restricted should the extension ever support Restricted Mode in a limited way.
const untrusted = pkg.capabilities?.untrustedWorkspaces;
assert.strictEqual(untrusted?.supported, false, 'capabilities.untrustedWorkspaces.supported must be false');
assert.ok(typeof untrusted.description === 'string' && untrusted.description.length > 0, 'capabilities.untrustedWorkspaces needs a description');
const settingProperties = pkg.contributes?.configuration?.properties ?? {};
for (const key of ['nikrun.cliPath', 'nikrun.nikrunHome', 'nikrun.lsp.logFile', 'nikrun.dap.logFile']) {
  assert.ok(settingProperties[key], `Missing setting '${key}'`);
  assert.strictEqual(settingProperties[key].scope, 'machine-overridable', `Setting '${key}' must have scope machine-overridable`);
  assert.ok((untrusted.restrictedConfigurations ?? []).includes(key), `Setting '${key}' must be listed in restrictedConfigurations`);
}
console.log('[PASS] Verified the nik binary settings are protected from untrusted workspaces');

const breakpointLanguages = new Set((pkg.contributes?.breakpoints ?? []).map((b) => b.language));
for (const lang of ['objectpascal', 'pascal']) {
  assert.ok(breakpointLanguages.has(lang), `Missing contributes.breakpoints entry for '${lang}'`);
}
const nikDebugger = (pkg.contributes?.debuggers ?? []).find((d) => d.type === 'nik');
assert.ok(nikDebugger, "Missing contributes.debuggers entry for type 'nik'");
assert.ok(nikDebugger.configurationAttributes?.launch, "Debugger 'nik' must declare configurationAttributes.launch");
assert.ok(Array.isArray(nikDebugger.initialConfigurations) && nikDebugger.initialConfigurations.length > 0, "Debugger 'nik' must declare initialConfigurations");
console.log('[PASS] Verified nik dap debugger & breakpoint contributions');

// VS Code runs the resolve methods of every provider registered for a debug type, so the provider
// that builds before launching must be registered exactly once, and the one registered for dynamic
// configurations must not resolve (or F5 would build twice).
const debugAdapterSource = fs.readFileSync(path.join(rootDir, 'src', 'debugAdapter.ts'), 'utf8');
const classBody = (name) => {
  const start = debugAdapterSource.indexOf(`export class ${name} `);
  assert.ok(start >= 0, `src/debugAdapter.ts must declare ${name}`);
  const next = debugAdapterSource.indexOf('\nexport class ', start + 1);
  return debugAdapterSource.slice(start, next < 0 ? undefined : next);
};
assert.ok(!classBody('NikDebugConfigurationProvider').includes('provideDebugConfigurations('),
  'NikDebugConfigurationProvider must not provide configurations: launch.json gets initialConfigurations');
assert.ok(!/resolveDebugConfiguration/.test(classBody('NikDynamicDebugConfigurationProvider')),
  'NikDynamicDebugConfigurationProvider must not resolve configurations');
const extensionSource = fs.readFileSync(path.join(rootDir, 'src', 'extension.ts'), 'utf8');
const providerRegistrations = extensionSource.match(/registerDebugConfigurationProvider\([^;]*?\)\s*,/gs) ?? [];
assert.strictEqual(providerRegistrations.length, 2, 'Expected one resolving and one dynamic debug configuration provider');
assert.strictEqual(providerRegistrations.filter((r) => r.includes('debugConfigProvider')).length, 1,
  'The resolving debug configuration provider must be registered exactly once');
console.log('[PASS] Verified the debug configuration providers resolve once');

// Configuration snippets are snippets: an unescaped ${workspaceFolder} is a snippet variable that VS Code
// replaces when inserting the snippet (by nothing, or by its name as placeholder), so launch variables
// must be written as \${...}; numbered placeholders such as ${1:program} stay.
const snippetStrings = (value) =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(snippetStrings)
      : [];
for (const snippet of nikDebugger.configurationSnippets ?? []) {
  for (const text of snippetStrings(snippet.body)) {
    assert.ok(
      !/(^|[^\\])\$\{(?!\d)/.test(text),
      `Configuration snippet '${snippet.label}' must escape launch variables as \\\${...}: ${text}`
    );
  }
}
console.log('[PASS] Verified configuration snippets escape launch variables');

for (const cmd of ['nikrun.runTests', 'nikrun.runTestsClean', 'nikrun.runTestsWithCoverage', 'nikrun.refreshTests']) {
  assert.ok(declaredCommands.has(cmd), `Missing contributed command '${cmd}'`);
}
assert.ok(
  (pkg.categories ?? []).includes('Testing'),
  "package.json categories must include 'Testing' so @category:\"testing\" finds the extension"
);
console.log('[PASS] Verified nik test commands and Testing category');

const nikTaskDef = (pkg.contributes?.taskDefinitions ?? []).find((t) => t.type === 'nik');
assert.ok(nikTaskDef, "Missing taskDefinition for type 'nik'");
const commandEnum = nikTaskDef.properties?.command?.enum ?? [];
assert.ok(
  commandEnum.includes('build') && commandEnum.includes('test'),
  "nik task definition command enum must contain 'build' and 'test'"
);
assert.strictEqual(nikTaskDef.properties?.filter?.type, 'array', "nik task definition must declare array property 'filter'");
assert.strictEqual(nikTaskDef.properties?.coverage?.type, 'boolean', "nik task definition must declare boolean property 'coverage'");
assert.strictEqual(
  pkg.contributes?.configuration?.properties?.['nikrun.test.autoRefresh']?.default,
  true,
  'nikrun.test.autoRefresh must default to true'
);
const mcpConfig = require(path.join(rootDir, 'out', 'mcpConfig.js'));
const mcpProviders = pkg.contributes?.mcpServerDefinitionProviders ?? [];
assert.deepStrictEqual(
  mcpProviders,
  [{ id: mcpConfig.McpProviderId, label: mcpConfig.McpServerLabel }],
  'package.json contributes.mcpServerDefinitionProviders must match mcpConfig.ts'
);
assert.strictEqual(
  pkg.contributes?.configuration?.properties?.[mcpConfig.McpEnabledSetting]?.default,
  true,
  `${mcpConfig.McpEnabledSetting} must default to true`
);
console.log('[PASS] Verified nik test task definition, MCP provider & settings');

// vscode-languageclient reads the trace level from `<client id>.trace.server`; the settings that
// restart `nik lsp` must exist, or a renamed setting would silently stop restarting the server.
const lspSettings = require(path.join(rootDir, 'out', 'lspSettings.js'));
const contributedSettings = pkg.contributes?.configuration?.properties ?? {};
assert.ok(
  lspSettings.TraceServerSetting in contributedSettings,
  `package.json must contribute '${lspSettings.TraceServerSetting}' (the language client id is '${lspSettings.LspClientId}')`
);
assert.deepStrictEqual(
  contributedSettings[lspSettings.TraceServerSetting].enum,
  ['off', 'messages', 'verbose'],
  `${lspSettings.TraceServerSetting} must offer off, messages and verbose`
);
for (const key of lspSettings.ServerSettings) {
  assert.ok(key in contributedSettings, `Server restart setting '${key}' is not contributed`);
}
// `nik lsp` checks the project on save unless started with --no-project-check
assert.strictEqual(contributedSettings['nikrun.lsp.checkProjectOnSave']?.type, 'boolean', 'nikrun.lsp.checkProjectOnSave must be a boolean');
assert.strictEqual(contributedSettings['nikrun.lsp.checkProjectOnSave']?.default, true, 'nikrun.lsp.checkProjectOnSave must default to true');
const inactiveRegions = require(path.join(rootDir, 'out', 'inactiveRegions.js'));
for (const key of inactiveRegions.InactiveRegionsSettings) {
  assert.ok(key in contributedSettings, `Inactive regions setting '${key}' is not contributed`);
}
assert.strictEqual(contributedSettings['nikrun.inactiveRegions.enabled']?.type, 'boolean', 'nikrun.inactiveRegions.enabled must be a boolean');
assert.strictEqual(contributedSettings['nikrun.inactiveRegions.enabled']?.default, true, 'nikrun.inactiveRegions.enabled must default to true');
assert.strictEqual(contributedSettings['nikrun.inactiveRegions.opacity']?.type, 'number', 'nikrun.inactiveRegions.opacity must be a number');
assert.strictEqual(contributedSettings['nikrun.inactiveRegions.opacity']?.default, 0.5, 'nikrun.inactiveRegions.opacity must default to 0.5');
console.log('[PASS] Verified language server settings');

const semanticScopes = pkg.contributes?.semanticTokenScopes ?? [];
const objectPascalSemanticScopes = semanticScopes.find((entry) => entry.language === 'objectpascal');
assert.ok(
  objectPascalSemanticScopes,
  "package.json contributes.semanticTokenScopes must declare an 'objectpascal' entry"
);
assert.deepStrictEqual(
  objectPascalSemanticScopes.scopes?.keyword,
  ['keyword.other.declaration.pascal', 'keyword'],
  "objectpascal semanticTokenScopes must map 'keyword' to ['keyword.other.declaration.pascal', 'keyword']"
);
console.log('[PASS] Verified objectpascal semanticTokenScopes keyword mapping');

// `nik lsp` is the only source of nik.yaml diagnostics, hover and completion; a bundled JSON
// schema would add a second, diverging set of diagnostics through the YAML extension, and
// nik.yaml / nik.yml get their own language id (`nik-yaml`) so third-party YAML extensions do not
// attach via `# yaml-language-server: $schema=...` and duplicate hover, completion or diagnostics.
assert.ok(!('yamlValidation' in (pkg.contributes ?? {})), 'package.json must not contribute yamlValidation for nik.yaml');
assert.ok(!fs.existsSync(path.join(rootDir, 'schemas')), 'schemas/ must not exist: nik lsp validates nik.yaml');
const manifestLang = (pkg.contributes?.languages ?? []).find((l) => l.id === projectRoot.ManifestLanguageId);
assert.ok(manifestLang, `package.json contributes.languages must declare '${projectRoot.ManifestLanguageId}'`);
assert.deepStrictEqual(
  manifestLang.filenames,
  projectRoot.ManifestFileNames,
  `Language '${projectRoot.ManifestLanguageId}' filenames must match projectRoot.ManifestFileNames`
);
assert.strictEqual(
  manifestLang.configuration,
  './manifest-language-configuration.json',
  `Language '${projectRoot.ManifestLanguageId}' must use ./manifest-language-configuration.json`
);
assert.ok(
  (pkg.activationEvents ?? []).includes(`onLanguage:${projectRoot.ManifestLanguageId}`),
  `activationEvents must include 'onLanguage:${projectRoot.ManifestLanguageId}'`
);
const manifestGrammar = (pkg.contributes?.grammars ?? []).find((g) => g.language === projectRoot.ManifestLanguageId);
assert.ok(manifestGrammar, `package.json contributes.grammars must declare '${projectRoot.ManifestLanguageId}'`);
assert.strictEqual(manifestGrammar.scopeName, 'source.yaml.nikrun');
const manifestGrammarJson = JSON.parse(fs.readFileSync(path.join(rootDir, manifestGrammar.path), 'utf8'));
assert.ok(
  Array.isArray(manifestGrammarJson.patterns) && manifestGrammarJson.patterns.some((p) => p.include === 'source.yaml'),
  `${manifestGrammar.path} must include built-in 'source.yaml'`
);
const manifestDefaults = pkg.contributes?.configurationDefaults?.[`[${projectRoot.ManifestLanguageId}]`];
assert.ok(manifestDefaults, `package.json contributes.configurationDefaults must configure '[${projectRoot.ManifestLanguageId}]'`);
assert.strictEqual(manifestDefaults['editor.insertSpaces'], true, `[${projectRoot.ManifestLanguageId}] must default editor.insertSpaces to true`);
assert.strictEqual(manifestDefaults['editor.tabSize'], 2, `[${projectRoot.ManifestLanguageId}] must default editor.tabSize to 2`);
assert.ok(
  !('explorer.fileNesting.enabled' in (pkg.contributes?.configurationDefaults ?? {})),
  'package.json must not force explorer.fileNesting.enabled globally via configurationDefaults'
);
const fileNestingPatterns = pkg.contributes?.configurationDefaults?.['explorer.fileNesting.patterns'];
assert.deepStrictEqual(
  fileNestingPatterns,
  Object.fromEntries(projectRoot.ManifestFileNames.map((name) => [name, 'nik.lock'])),
  'package.json contributes.configurationDefaults["explorer.fileNesting.patterns"] must nest nik.lock under every manifest name'
);
console.log('[PASS] Verified nik.yaml uses dedicated nik-yaml language, nests nik.lock and is left to nik lsp (no bundled JSON schema)');

// Profiles, Free Pascal version, target and SDK come from `nik manifest --json`, which resolves
// nik.yaml like `nik build`; the extension reads no file contents itself (heuristics went wrong).
const srcDir = path.join(rootDir, 'src');
for (const name of fs.readdirSync(srcDir).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'))) {
  const source = fs.readFileSync(path.join(srcDir, name), 'utf8');
  assert.ok(!/\breadFile(Sync)?\s*\(/.test(source), `src/${name} must not read files itself (ask nik manifest --json)`);
}
console.log('[PASS] Verified nik.yaml facts come from nik manifest (no file reading in src/)');

const brandAssets = [
  'images/icon.png',
  'images/file-icon-light.svg',
  'images/file-icon-dark.svg',
  'images/nikrun-icons.woff',
  'images/activity-bar-icon.svg'
];
for (const rel of brandAssets) {
  const full = path.join(rootDir, rel);
  assert.ok(fs.existsSync(full), `Missing synced brand asset: ${rel}`);
  assert.ok(fs.statSync(full).size > 128, `Brand asset unexpectedly small: ${rel}`);
  console.log(`[PASS] Verified ${rel}`);
}

const bundlePath = path.join(rootDir, 'dist', 'extension.js');
assert.ok(fs.existsSync(bundlePath), 'Bundled dist/extension.js does not exist');
const bundleStat = fs.statSync(bundlePath);
assert.ok(bundleStat.size > 1024, 'Bundled dist/extension.js is unexpectedly small');
console.log(`[PASS] Verified bundle dist/extension.js (${Math.round(bundleStat.size / 1024)} KB)`);

const bundleSource = fs.readFileSync(bundlePath, 'utf8');
assert.ok(
  bundleSource.includes('createTestController') &&
    bundleSource.includes('--json-stream') &&
    bundleSource.includes('Run with Coverage') &&
    bundleSource.includes('registerMcpServerDefinitionProvider'),
  'Bundled dist/extension.js does not contain the Test Explorer coverage profile or MCP provider'
);
console.log('[PASS] Verified testController (with coverage) and mcpProvider are bundled');

assert.ok(
  bundleSource.includes('registerDebugAdapterDescriptorFactory') && bundleSource.includes('registerDebugConfigurationProvider'),
  'Bundled dist/extension.js does not register the nik dap debug adapter'
);
console.log('[PASS] Verified debugAdapter is bundled');

assert.ok(
  bundleSource.includes('createTreeView') && bundleSource.includes('nikrun.projectsView'),
  'Bundled dist/extension.js does not contain the Nikrun sidebar tree views'
);
console.log('[PASS] Verified sidebar views are bundled');

// README.md (GitHub) and marketplace.md (VS Code Marketplace page via --readme-path): a replacement
// character means one was saved with a wrong encoding somewhere and shows up as garbage.
for (const docFile of ['README.md', 'marketplace.md']) {
  const docPath = path.join(rootDir, docFile);
  assert.ok(fs.existsSync(docPath), `Missing documentation file: ${docFile}`);
  const docText = fs.readFileSync(docPath, 'utf8');
  assert.ok(!docText.includes('\uFFFD'), `${docFile} contains U+FFFD replacement characters (broken encoding)`);
}
const marketplaceText = fs.readFileSync(path.join(rootDir, 'marketplace.md'), 'utf8');
assert.ok(
  !/<picture\b/i.test(marketplaceText) && !/#gh-(dark|light)-mode-only\b/i.test(marketplaceText),
  'marketplace.md must not use <picture> or #gh-*-mode-only (stripped/unsupported by VS Code Extension Details renderer)'
);
assert.ok(
  !/^#\s+/m.test(marketplaceText.replace(/```[\s\S]*?```/g, '')),
  'marketplace.md must not repeat a top-level # H1 heading below the native VS Code extension header'
);
const buildPs1 = fs.readFileSync(path.join(rootDir, 'build.ps1'), 'utf8');
assert.match(buildPs1, /vsce\s+package\s+--readme-path\s+marketplace\.md\b/, 'build.ps1 must package with --readme-path marketplace.md');
console.log('[PASS] Verified README.md, marketplace.md (no <picture> / redundant H1) and vsce --readme-path');
