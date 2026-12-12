const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const brandDir = path.join(rootDir, 'brand');
const imagesDir = path.join(rootDir, 'images');

// Brand asset (relative to brand/) -> file name in images/. All of them are generated and
// committed in the brand repository; this script only copies them.
const assets = [
  // Marketplace icon (256x256 PNG)
  ['png/nikrun-icon-256.png', 'icon.png'],
  // Object Pascal language file icons
  ['svg/nikrun-icon-light.svg', 'file-icon-light.svg'],
  ['svg/nikrun-icon-dark-mono.svg', 'file-icon-dark.svg'],
  // Single-glyph icon font (U+E001) for contributes.icons
  ['font/nikrun-icons.woff', 'nikrun-icons.woff'],
  // Activity bar container mask icon
  ['svg/nikrun-icon-light.svg', 'activity-bar-icon.svg']
];

const missing = assets.filter(([source]) => !fs.existsSync(path.join(brandDir, source)));
if (missing.length > 0) {
  throw new Error(
    `Nikrun brand assets missing in '${brandDir}': ${missing.map(([source]) => source).join(', ')}. ` +
      'Run: git submodule update --init --depth 1'
  );
}

fs.mkdirSync(imagesDir, { recursive: true });
for (const [source, target] of assets) {
  fs.copyFileSync(path.join(brandDir, source), path.join(imagesDir, target));
}

console.log(`[sync-brand] Synced ${assets.map(([, target]) => target).join(', ')}`);
