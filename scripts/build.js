'use strict';

// Copy only the files the browser needs into dist/. No build tools, no deps.

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');

const FILES = [
  'index.html',
  'styles.css',
  'budget-core.js',
  'export.js',
  'app.js',
  'sw.js',
  'manifest.webmanifest',
  'icon.svg'
];

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

for (const name of FILES) {
  fs.copyFileSync(path.join(root, name), path.join(dist, name));
  console.log('dist/' + name);
}

console.log(`Built ${FILES.length} files into dist/`);
