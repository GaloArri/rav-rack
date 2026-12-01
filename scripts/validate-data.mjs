import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const errors = [];
const warn = [];

function readJson(rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) {
    errors.push(`Missing file: ${rel}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    errors.push(`Invalid JSON in ${rel}: ${e.message}`);
    return null;
  }
}

const catalog = readJson('data/catalog.json');
const cases = readJson('data/cases.json');
const portsFront = readJson('data/ports-front.json');
const portsRear = readJson('data/ports-rear.json');
const photos = readJson('data/photos.json');

// 1. Validate catalog.json
const libNames = new Set();
if (Array.isArray(catalog)) {
  catalog.forEach((item, i) => {
    if (!item.name || typeof item.name !== 'string') errors.push(`catalog[${i}]: missing name`);
    if (!item.cat || typeof item.cat !== 'string') errors.push(`catalog[${i}] (${item.name}): missing cat`);
    if (libNames.has(item.name)) errors.push(`catalog[${i}]: duplicate name "${item.name}"`);
    libNames.add(item.name);
    if (typeof item.depth !== 'number' || item.depth <= 0) errors.push(`catalog[${i}] (${item.name}): invalid depth`);
    if (typeof item.kg !== 'number' || item.kg < 0) errors.push(`catalog[${i}] (${item.name}): invalid kg`);
    if (item.kind === 'loose' && (!item.lw || !item.lh)) errors.push(`catalog[${i}] (${item.name}): loose item missing lw/lh`);
    if (item.kind !== 'loose' && item.kind !== 'dcon' && (!item.u || item.u <= 0)) errors.push(`catalog[${i}] (${item.name}): rack item missing u`);
  });
} else {
  errors.push('data/catalog.json must be an array');
}

// 2. Validate cases.json
const caseIds = new Set();
if (Array.isArray(cases)) {
  cases.forEach((c, i) => {
    const id = `${c.brand} ${c.model}`.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
    if (!c.brand || !c.model) errors.push(`cases[${i}]: missing brand/model`);
    if (caseIds.has(id)) errors.push(`cases[${i}]: duplicate id "${id}"`);
    caseIds.add(id);
    for (const k of ['u', 'depth', 'W', 'H', 'D', 'kg']) {
      if (typeof c[k] !== 'number' || c[k] <= 0) errors.push(`cases[${i}] (${c.model}): invalid ${k}`);
    }
  });
} else {
  errors.push('data/cases.json must be an array');
}

// 3. Validate photos.json + disk files
const referencedPhotos = new Set();
if (photos && typeof photos === 'object') {
  for (const [key, relPath] of Object.entries(photos)) {
    const parts = key.split('|');
    if (parts.length !== 2 || !['front', 'rear'].includes(parts[1])) {
      errors.push(`photos.json: invalid key "${key}" (expected "<Model>|front|rear")`);
      continue;
    }
    if (!libNames.has(parts[0])) warn.push(`photos.json: "${parts[0]}" not found verbatim in catalog.json`);
    const abs = path.join(root, relPath);
    if (!fs.existsSync(abs)) {
      errors.push(`photos.json: missing file "${relPath}" for "${key}"`);
    } else if (fs.statSync(abs).size < 100) {
      errors.push(`photos.json: suspiciously small file "${relPath}"`);
    }
    referencedPhotos.add(path.basename(relPath));
  }
  const photosDir = path.join(root, 'photos');
  if (fs.existsSync(photosDir)) {
    for (const fn of fs.readdirSync(photosDir)) {
      if (!referencedPhotos.has(fn)) warn.push(`Unreferenced file in photos/: ${fn}`);
    }
  }
}

// 4. Validate ports-front.json and ports-rear.json
const validDirs = new Set(['in', 'out', 'io', 'pwr']);
for (const [label, db] of [['data/ports-front.json', portsFront], ['data/ports-rear.json', portsRear]]) {
  if (!db || typeof db !== 'object') continue;
  for (const [model, ports] of Object.entries(db)) {
    if (!libNames.has(model)) warn.push(`${label}: "${model}" not found verbatim in catalog.json`);
    if (!Array.isArray(ports)) { errors.push(`${label}[${model}]: expected array`); continue; }
    ports.forEach((p, idx) => {
      if (!Array.isArray(p) || p.length !== 6) { errors.push(`${label}[${model}][${idx}]: expected 6-tuple`); return; }
      const [t, x, y, name, dir, sig] = p;
      if (typeof t !== 'string' || typeof name !== 'string' || typeof sig !== 'string') errors.push(`${label}[${model}][${idx}]: invalid string field`);
      if (typeof x !== 'number' || x < 0 || x > 100 || typeof y !== 'number' || y < 0 || y > 100) errors.push(`${label}[${model}][${idx}]: coordinates out of 0..100 (${x}, ${y})`);
      if (!validDirs.has(dir)) errors.push(`${label}[${model}][${idx}]: invalid dir "${dir}"`);
    });
  }
}

// 5. Validate styles.css exists & index.html script syntax
if (!fs.existsSync(path.join(root, 'styles.css'))) errors.push('Missing styles.css');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
if (!html.includes('href="styles.css"')) errors.push('index.html does not link styles.css');
const lines = html.split(/\r?\n/);
const asyncStart = lines.findIndex(l => l.trim() === '(async function(){');
const scriptEnd = lines.lastIndexOf('</script>');
if (asyncStart < 0 || scriptEnd < asyncStart) {
  errors.push('Could not locate main <script> block in index.html');
} else {
  const js = lines.slice(asyncStart, scriptEnd).join('\n');
  try {
    new vm.Script(js, { filename: 'index.html' });
  } catch (e) {
    errors.push(`Syntax error in index.html main script: ${e.message}`);
  }
}

console.log(`Catalog: ${catalog?.length ?? 0} devices | Cases: ${cases?.length ?? 0} | Photos: ${Object.keys(photos || {}).length} | Ports F/R: ${Object.keys(portsFront || {}).length}/${Object.keys(portsRear || {}).length}`);
if (warn.length) {
  console.log(`Warnings (${warn.length}):`);
  warn.forEach(w => console.log('  WARN:', w));
}
if (errors.length) {
  console.error(`Errors (${errors.length}):`);
  errors.forEach(e => console.error('  ERR:', e));
  process.exit(1);
}
console.log('ALL CHECKS PASSED.');
