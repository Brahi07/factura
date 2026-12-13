#!/usr/bin/env node
// Prépare le déploiement : génère la liste de fichiers du service worker + un numéro de version
// calculé à partir du CONTENU des fichiers (nouveau déploiement => nouveau cache => mise à jour automatique).
// Usage : node tools/build.mjs
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');
const SKIP = new Set(['sw.js', 'config.js', '_headers']); // config.js : réseau d'abord ; sw.js : ne se met pas en cache lui-même

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(ROOT)
  .map((p) => relative(ROOT, p).split(sep).join('/'))
  .filter((f) => !SKIP.has(f) && !f.endsWith('.map') && !f.startsWith('.'))
  .sort();

const hash = createHash('sha256');
for (const f of files) { hash.update(f); hash.update(readFileSync(join(ROOT, f))); }
const version = hash.digest('hex').slice(0, 12);

const precache = ['./', ...files.filter((f) => f !== 'index.html')];
const block = `// BUILD:START\nconst VERSION = '${version}';\nconst PRECACHE = ${JSON.stringify(precache, null, 2)};\n// BUILD:END`;

const swPath = join(ROOT, 'sw.js');
const sw = readFileSync(swPath, 'utf8');
const next = sw.replace(/\/\/ BUILD:START[\s\S]*?\/\/ BUILD:END/, block);
writeFileSync(swPath, next);
console.log(`Service worker : version ${version}, ${precache.length} fichiers pré-chargés.`);
