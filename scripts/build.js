// Usage: node scripts/build.js   (run automatically by GitHub Actions)
const fs = require('fs');
const path = require('path');
const { buildAll } = require('../admin/build.js');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const data = JSON.parse(read('data/gallery.json'));
const missing = data.items.filter(it => !fs.existsSync(path.join(root, it.src)));
if (missing.length) console.log('::warning::Listed but missing: ' + missing.map(m => m.src).join(', '));
data.items = data.items.filter(it => !missing.includes(it));
data.items.forEach(it => { if (it.thumb && !fs.existsSync(path.join(root, it.thumb))) delete it.thumb; });
const day = process.env.LASTMOD;
if (day && day > data.updated) data.updated = day;
for (const [file, text] of Object.entries(buildAll(read('index.html'), data))) fs.writeFileSync(path.join(root, file), text);
console.log('Built ' + data.items.length + ' photos.');
