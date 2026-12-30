/* Gallery admin. No server and no stored credentials: talks to the GitHub API with a key you type in. */
'use strict';
(() => {
const $ = id => document.getElementById(id);
const API = 'https://api.github.com';
const VAULT = 'rvk-admin-vault';
const THUMB_W = 500, MAX_SIDE = 2048, MAX_BYTES = 25 * 1024 * 1024;

let token = '', repo = '', branch = 'main';
let data = null, original = '', tree = new Map(), jsonSha = '';
let uploads = new Map();   // path -> {blob}
let removals = new Set();  // paths to delete from the repository
let renames = new Map();   // new path -> blob sha of the old file
let previews = new Map();  // path -> object URL
let selected = new Set(), dirty = false, busy = false, editing = null, queue = [], idle;

/* ---------- GitHub ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function gh(path, options = {}, tries = 4) {
  const res = await fetch(API + '/repos/' + repo + path, {
    ...options, cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28' }
  });
  if (res.ok) return res.status === 204 ? null : res.json();
  const body = await res.json().catch(() => ({}));
  const wait = Number(res.headers.get('retry-after'));
  if (tries > 1 && (res.status === 429 || (res.status === 403 && /rate limit/i.test(body.message || '')))) {
    say('GitHub asked us to slow down. Waiting…');
    await sleep((wait || 60) * 1000);
    return gh(path, options, tries - 1);
  }
  const hints = { 401: 'The access key is wrong or has expired.', 403: 'This key is not allowed to do that. It needs "Contents: Read and write".', 404: 'Repository not found, or the key has no access to it.' };
  const err = new Error(hints[res.status] || body.message || ('GitHub error ' + res.status));
  err.status = res.status;
  throw err;
}
const b64ToBytes = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));
const bytesToB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
const blobBytes = async sha => b64ToBytes((await gh('/git/blobs/' + sha)).content);
const blobText = async sha => new TextDecoder().decode(await blobBytes(sha));
const makeBlob = async bytes => (await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: bytesToB64(bytes), encoding: 'base64' }) })).sha;

async function headState() {
  const ref = await gh('/git/ref/heads/' + branch);
  const commit = await gh('/git/commits/' + ref.object.sha);
  const t = await gh('/git/trees/' + commit.tree.sha + '?recursive=1');
  if (t.truncated) throw new Error('Repository is too large to list safely.');
  return { commit: ref.object.sha, tree: commit.tree.sha, files: new Map(t.tree.filter(e => e.type === 'blob').map(e => [e.path, e.sha])) };
}

async function load() {
  const state = await headState();
  tree = state.files;
  jsonSha = tree.get('data/gallery.json');
  if (!jsonSha) throw new Error('data/gallery.json is not in the repository yet. Upload all the new files first.');
  original = await blobText(jsonSha);
  data = JSON.parse(original);
  uploads = new Map(); removals = new Set(); renames = new Map(); selected = new Set();
  data.items.forEach((it, i) => it.id = i + 1);
  setDirty(false);
  render();
}

/* ---------- Sign in (key kept in memory; optionally encrypted on this device) ---------- */
async function keyFrom(pin, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const readVault = () => { try { return JSON.parse(localStorage.getItem(VAULT)); } catch { return null; } };
function showSaved() {
  const v = readVault();
  $('savedBox').hidden = !v; $('tokenBox').hidden = !!v;
  if (v) $('repo').value = v.repo;
}
$('remember').onchange = e => $('pinRow').hidden = !e.target.checked;
$('forget').onclick = () => { localStorage.removeItem(VAULT); showSaved(); };
$('loginForm').onsubmit = async e => {
  e.preventDefault();
  const error = $('loginError'), button = e.submitter;
  error.textContent = ''; button.disabled = true;
  try {
    const v = readVault();
    repo = $('repo').value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Repository must look like name/name.');
    if (v) {
      try {
        const k = await keyFrom($('pinUnlock').value, b64ToBytes(v.salt));
        token = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(v.iv) }, k, b64ToBytes(v.data)));
        repo = v.repo;
      } catch { throw new Error('Wrong PIN phrase.'); }
    } else token = $('token').value.trim();
    if (!token) throw new Error('Enter your access key.');
    const info = await gh('');
    if (!info.permissions || !info.permissions.push) throw new Error('This key cannot write to the repository.');
    branch = info.default_branch;
    await load();
    if (!v && $('remember').checked) {
      if ($('pinNew').value.length < 8) throw new Error('PIN phrase needs 8 characters or more.');
      const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
      const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom($('pinNew').value, salt), new TextEncoder().encode(token));
      localStorage.setItem(VAULT, JSON.stringify({ repo, salt: bytesToB64(salt), iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(enc)) }));
    }
    $('token').value = $('pinNew').value = $('pinUnlock').value = '';
    $('login').hidden = true; $('app').hidden = false;
    touch();
  } catch (err) { token = ''; error.textContent = err.message; }
  button.disabled = false;
};
function signOut() { token = ''; dirty = false; location.reload(); }
$('logout').onclick = () => { if (!dirty || confirm('You have unpublished changes. Sign out and lose them?')) signOut(); };
function touch() {
  clearTimeout(idle);
  if (token) idle = setTimeout(() => (busy || dirty) ? touch() : signOut(), 30 * 60 * 1000);
}
['click', 'keydown'].forEach(n => addEventListener(n, touch));
addEventListener('beforeunload', e => { if (dirty || busy) e.preventDefault(); });

/* ---------- Grid ---------- */
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const say = text => $('status').textContent = text;
function setDirty(value) {
  dirty = value;
  $('publish').disabled = $('discard').disabled = !value || busy;
  say(value ? 'You have unpublished changes.' : 'No changes yet.');
}
const path = p => p.split('/').map(encodeURIComponent).join('/');
function picture(it) {
  const img = el('img', { alt: '', loading: 'lazy', draggable: false });
  const p = it.thumb && tree.has(it.thumb) ? it.thumb : it.src;
  img.src = previews.get(it.src) || '../' + path(p);
  img.onerror = () => { img.onerror = null; img.src = 'https://raw.githubusercontent.com/' + repo + '/' + branch + '/' + path(p); };
  return img;
}
function render() {
  const q = $('search').value.trim().toLowerCase();
  const nodes = [];
  data.items.forEach((it, i) => {
    if (q && !(it.caption + ' ' + it.alt + ' ' + it.src).toLowerCase().includes(q)) return;
    const pick = el('input', { type: 'checkbox', className: 'pick', checked: selected.has(it.id), ariaLabel: 'Select ' + it.caption });
    pick.onchange = () => { pick.checked ? selected.add(it.id) : selected.delete(it.id); render(); };
    const btn = (label, title, fn) => el('button', { type: 'button', textContent: label, title, ariaLabel: title, onclick: fn });
    const li = el('li', { draggable: !q, className: (selected.has(it.id) ? 'sel ' : '') + (it.changed ? 'changed' : '') },
      el('figure', {}, picture(it), el('span', { className: 'pos', textContent: i + 1 }), pick),
      el('p', { textContent: it.caption, title: it.alt }),
      el('div', { className: 'tools' },
        btn('⤒', 'Move to first', () => move([it], 0)), btn('←', 'Move earlier', () => move([it], i - 1)),
        btn('→', 'Move later', () => move([it], i + 1)), btn('Edit', 'Edit', () => openEditor(it)),
        btn('✕', 'Delete', () => remove([it]))));
    li.ondragstart = e => e.dataTransfer.setData('text/x-rvk', String(it.id));
    li.ondragover = e => { if (e.dataTransfer.types.includes('text/x-rvk')) { e.preventDefault(); li.classList.add('over'); } };
    li.ondragleave = () => li.classList.remove('over');
    li.ondrop = e => {
      const id = Number(e.dataTransfer.getData('text/x-rvk'));
      if (!id) return;
      e.preventDefault(); e.stopPropagation();
      const from = data.items.find(x => x.id === id);
      if (from && from !== it) move([from], i);
    };
    nodes.push(li);
  });
  $('grid').replaceChildren(...nodes);
  $('count').textContent = data.items.length + ' photos';
  $('selbar').hidden = !selected.size;
  $('selcount').textContent = selected.size + ' selected';
}
function move(list, to) {
  const rest = data.items.filter(x => !list.includes(x));
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, ...list);
  list.forEach(x => x.changed = true);
  data.items = rest; setDirty(true); render();
}
function remove(list) {
  const what = list.length === 1 ? '"' + list[0].caption + '"' : list.length + ' photos';
  if (!confirm('Delete ' + what + '? The file is removed from the site when you publish.')) return;
  list.forEach(it => {
    [it.src, it.thumb].filter(Boolean).forEach(p => { uploads.delete(p); renames.delete(p); if (tree.has(p)) removals.add(p); });
    selected.delete(it.id);
  });
  data.items = data.items.filter(x => !list.includes(x));
  setDirty(true); render();
}
const chosen = () => data.items.filter(x => selected.has(x.id));
$('selTop').onclick = () => move(chosen(), 0);
$('selEnd').onclick = () => move(chosen(), data.items.length);
$('selDelete').onclick = () => remove(chosen());
$('selClear').onclick = () => { selected.clear(); render(); };
$('search').oninput = render;
$('discard').onclick = () => { if (confirm('Throw away all unpublished changes?')) load().catch(e => alert(e.message)); };

/* ---------- Images ---------- */
async function decode(blob) { return createImageBitmap(blob, { imageOrientation: 'from-image' }); }
async function draw(bitmap, width, height, type, quality) {
  const c = el('canvas', { width, height }), ctx = c.getContext('2d');
  if (type === 'image/jpeg') { ctx.fillStyle = '#0d0d0d'; ctx.fillRect(0, 0, width, height); }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Could not process this picture.')), type, quality));
}
const extFor = type => type === 'image/png' ? '.png' : type === 'image/webp' ? '.webp' : '.jpg';
/* Returns the picture to upload (location data removed) and its thumbnail. */
async function prepare(file, keepOriginal) {
  const bitmap = await decode(file);
  let blob = file, w = bitmap.width, h = bitmap.height;
  if (!keepOriginal && (Math.max(w, h) > MAX_SIDE || file.size > 900 * 1024)) {
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    w = Math.round(w * k); h = Math.round(h * k);
    blob = await draw(bitmap, w, h, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88);
  }
  if (blob === file) {
    if (file.type === 'image/jpeg') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (RVKBuild.stripGps(bytes)) blob = new Blob([bytes], { type: file.type });
    } else blob = await draw(bitmap, w, h, file.type, 0.92);
  }
  if (blob.size > MAX_BYTES) throw new Error('This picture is over 25 MB. Untick "Keep original".');
  const thumb = await thumbnail(bitmap);
  bitmap.close();
  return { blob, w, h, thumb };
}
async function thumbnail(bitmap) {
  if (bitmap.width <= THUMB_W) return null;
  const h = Math.round(bitmap.height * THUMB_W / bitmap.width);
  return { blob: await draw(bitmap, THUMB_W, h, 'image/jpeg', 0.82), w: THUMB_W };
}
const thumbPath = src => 'IMAGES/thumbs/' + src.split('/').pop() + '.jpg';
const cleanName = name => name.replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^\.+/, '').trim();
function taken(p, own) {
  const low = p.toLowerCase();
  return data.items.some(x => x !== own && x.src.toLowerCase() === low) ||
    [...tree.keys()].some(k => k.toLowerCase() === low && !removals.has(k) && (!own || k !== own.src));
}
function uniqueSrc(stem, ext, own) {
  let p = 'IMAGES/' + stem + ext, n = 2;
  while (taken(p, own) || uploads.has(p)) p = 'IMAGES/' + stem + ' - ' + n++ + ext;
  return p;
}

/* ---------- Add / edit ---------- */
function addFiles(list) {
  const good = [...list].filter(f => /^image\/(jpeg|png|webp)$/.test(f.type));
  if (good.length < list.length) alert('Only JPG, PNG and WEBP pictures can be added. (iPhone HEIC photos must be converted to JPG first.)');
  queue.push(...good.map(file => ({ file })));
  if (!$('editor').open) nextInQueue();
}
function nextInQueue() { const job = queue.shift(); if (job) openEditor(null, job); }
$('files').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
addEventListener('dragover', e => { if (!$('app').hidden && e.dataTransfer.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', e => { if (!$('app').hidden && e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });

function openEditor(item, job) {
  editing = { item, file: job && job.file, existing: job && job.existing, url: '' };
  const stem = p => p.split('/').pop().replace(/\.[^.]+$/, '');
  $('editTitle').textContent = item ? 'Edit photo' : 'Add photo' + (queue.length ? ' (' + queue.length + ' more waiting)' : '');
  $('fCaption').value = item ? item.caption : '';
  $('fAlt').value = item ? item.alt : '';
  $('fDesc').value = item ? item.description || '' : '';
  $('fName').value = item ? stem(item.src) : stem(editing.existing || cleanName(editing.file.name));
  $('fName').disabled = !!editing.existing;
  $('fPos').value = item ? data.items.indexOf(item) + 1 : data.items.length + 1;
  $('fPos').max = data.items.length + (item ? 0 : 1);
  $('replaceLabel').hidden = !item;
  $('origRow').hidden = !editing.file; $('fOriginal').checked = false;
  $('editError').textContent = ''; $('replace').value = '';
  if (editing.file) $('editImg').src = editing.url = URL.createObjectURL(editing.file);
  else $('editImg').src = item ? picture(item).src : '../' + path(editing.existing);
  count();
  $('editor').showModal();
}
const count = () => $('altCount').textContent = $('fAlt').value.length + ' characters. Aim for one clear sentence, about 80–150.';
$('fAlt').oninput = count;
$('replace').onchange = e => {
  const f = e.target.files[0];
  if (!f || !/^image\/(jpeg|png|webp)$/.test(f.type)) return;
  editing.file = f; $('origRow').hidden = false;
  $('editImg').src = editing.url = URL.createObjectURL(f);
};
$('editCancel').onclick = () => { $('editor').close(); nextInQueue(); };
$('editor').oncancel = () => setTimeout(nextInQueue);
$('editForm').onsubmit = async e => {
  e.preventDefault();
  const item = editing.item, caption = $('fCaption').value.trim(), alt = $('fAlt').value.trim();
  const stem = cleanName($('fName').value), fail = m => { $('editError').textContent = m; $('editSave').disabled = false; };
  if (!caption || !alt || !stem) return fail('Caption, alt text and file name are required.');
  $('editSave').disabled = true;
  try {
    const next = item ? { ...item } : { id: Date.now() + Math.random(), added: new Date().toISOString().slice(0, 10) };
    if (item && (caption !== item.caption || alt !== item.alt)) delete next.label;
    next.caption = caption; next.alt = alt; next.changed = true;
    if ($('fDesc').value.trim()) next.description = $('fDesc').value.trim(); else delete next.description;

    if (editing.existing) {
      next.src = editing.existing;
      const bitmap = await decode(await (await fetch('../' + path(next.src))).blob());
      next.w = bitmap.width; next.h = bitmap.height; bitmap.close();
    } else if (editing.file) {
      const ready = await prepare(editing.file, $('fOriginal').checked);
      const ext = extFor(ready.blob.type);
      if (item) [item.src, item.thumb].filter(Boolean).forEach(p => { uploads.delete(p); renames.delete(p); if (tree.has(p)) removals.add(p); });
      next.src = uniqueSrc(stem, ext, item); next.w = ready.w; next.h = ready.h;
      uploads.set(next.src, ready.blob); removals.delete(next.src);
      previews.set(next.src, URL.createObjectURL(ready.blob));
      delete next.thumb; delete next.tw;
      if (ready.thumb) {
        next.thumb = thumbPath(next.src); next.tw = ready.thumb.w;
        uploads.set(next.thumb, ready.thumb.blob); removals.delete(next.thumb);
      }
    } else {
      const ext = item.src.slice(item.src.lastIndexOf('.'));
      const src = 'IMAGES/' + stem + ext;
      if (src !== item.src) {
        if (taken(src, item)) return fail('Another file already has that name.');
        const rename = (from, to) => {
          if (uploads.has(from)) { uploads.set(to, uploads.get(from)); uploads.delete(from); }
          else {
            const sha = renames.get(from) || tree.get(from);
            if (!sha) throw new Error('Original file not found: ' + from);
            renames.delete(from); renames.set(to, sha);
          }
          if (tree.has(from)) removals.add(from);
          removals.delete(to);
          if (previews.has(from)) previews.set(to, previews.get(from));
        };
        rename(item.src, src);
        previews.set(src, previews.get(src) || $('editImg').src);
        next.src = src;
        if (item.thumb) { next.thumb = thumbPath(src); rename(item.thumb, next.thumb); }
      }
    }
    if (item) data.items.splice(data.items.indexOf(item), 1);
    data.items.splice(Math.max(0, Math.min(Number($('fPos').value) - 1, data.items.length)), 0, next);
    if (item && selected.delete(item.id)) selected.add(next.id);
    setDirty(true); render(); $('editor').close(); nextInQueue();
  } catch (err) { fail(err.message); }
  $('editSave').disabled = false;
};

/* ---------- Publish: one commit with pictures, page, sitemap and llms files ---------- */
async function publish() {
  busy = true; setDirty(true);
  const bar = $('progress'); bar.hidden = false;
  try {
    say('Checking the repository…');
    let state = await headState();
    if (state.files.get('data/gallery.json') !== jsonSha) throw new Error('The gallery was changed somewhere else after you signed in. Note your edits, press Discard to reload, and redo them.');
    const entries = [], file = (p, sha) => entries.push({ path: p, mode: '100644', type: 'blob', sha });
    bar.max = uploads.size + 3; bar.value = 0;
    for (const [p, blob] of uploads) {
      say('Uploading ' + (bar.value + 1) + ' of ' + uploads.size + '…');
      file(p, await makeBlob(new Uint8Array(await blob.arrayBuffer())));
      bar.value++;
      if (uploads.size > 40) await sleep(800); // stay under GitHub's upload speed limit
    }
    renames.forEach((sha, p) => file(p, sha));

    const next = { ...data, updated: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
      items: data.items.map(({ id, changed, ...rest }) => rest) };
    const jsonText = JSON.stringify(next, null, 1);
    for (let attempt = 0; ; attempt++) {
      say('Building page, sitemap and llms files…');
      const built = RVKBuild.buildAll(await blobText(state.files.get('index.html')), next);
      built['data/gallery.json'] = jsonText;
      const all = entries.slice();
      for (const [p, text] of Object.entries(built)) all.push({ path: p, mode: '100644', type: 'blob', content: text });
      removals.forEach(p => { if (state.files.has(p)) all.push({ path: p, mode: '100644', type: 'blob', sha: null }); });
      say('Saving…');
      const newTree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: state.tree, tree: all }) });
      const commit = await gh('/git/commits', { method: 'POST', body: JSON.stringify({ message: 'Gallery update from admin panel', tree: newTree.sha, parents: [state.commit] }) });
      try { await gh('/git/refs/heads/' + branch, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false }) }); break; }
      catch (err) {
        if (err.status !== 422 || attempt >= 2) throw err;
        state = await headState();
        if (state.files.get('data/gallery.json') !== jsonSha) throw new Error('The gallery changed while publishing. Nothing was saved; reload and try again.');
      }
    }
    busy = false;
    await load();
    say('Published. The live site updates in 1–3 minutes.');
  } catch (err) {
    busy = false; setDirty(true);
    say('Not published: ' + err.message);
    alert('Not published.\n\n' + err.message);
  }
  bar.hidden = true;
}
$('publish').onclick = () => {
  if (confirm('Publish ' + data.items.length + ' photos to your live website?\n' + uploads.size + ' file(s) to upload, ' + removals.size + ' to remove or rename.')) publish();
};

/* ---------- Health check ---------- */
function section(title, note, button, list) {
  const box = el('div', { className: 'check' }, el('strong', { textContent: title }), el('p', { className: 'muted', textContent: note }));
  if (list && list.length) box.append(el('ul', {}, ...list));
  if (button) box.append(button);
  return box;
}
async function eachWithProgress(list, label, fn) {
  const wasDirty = dirty;
  busy = true; $('healthBox').close(); setDirty(dirty);
  let done = 0, failed = 0;
  for (const x of list) {
    say(label + ' ' + (++done) + ' of ' + list.length + '…');
    try { await fn(x); } catch { failed++; }
  }
  busy = false; setDirty(wasDirty || uploads.size > 0 || removals.size > 0 || list.some(x => x.thumb)); render();
  if (failed) alert(failed + ' picture(s) could not be processed.');
}
function healthCheck() {
  const items = data.items;
  const noThumb = items.filter(x => !x.thumb && x.w > THUMB_W);
  const used = new Set(items.map(x => x.src));
  const unlisted = [...tree.keys()].filter(p => /^IMAGES\/[^/]+\.(jpe?g|png|webp)$/i.test(p) && !used.has(p) && !removals.has(p));
  const seen = {};
  items.forEach(x => (seen[x.alt.toLowerCase()] = seen[x.alt.toLowerCase()] || []).push(x));
  const dup = Object.values(seen).filter(g => g.length > 1).flat();
  const link = x => el('li', {}, el('button', { type: 'button', className: 'link', textContent: (items.indexOf(x) + 1) + '. ' + x.caption, onclick: () => { $('healthBox').close(); openEditor(x); } }));

  const thumbs = el('button', { className: 'primary', textContent: 'Create ' + noThumb.length + ' thumbnails', onclick: () =>
    eachWithProgress(noThumb, 'Creating thumbnail', async it => {
      const bitmap = await decode(new Blob([await blobBytes(renames.get(it.src) || tree.get(it.src))]));
      const t = await thumbnail(bitmap);
      it.w = bitmap.width; it.h = bitmap.height; bitmap.close();
      if (t) { it.thumb = thumbPath(it.src); it.tw = t.w; uploads.set(it.thumb, t.blob); removals.delete(it.thumb); }
    }) });
  const gps = el('button', { textContent: 'Find and remove GPS location from photos', onclick: () => {
    let cleaned = 0;
    eachWithProgress(items.filter(x => /\.jpe?g$/i.test(x.src)), 'Checking', async it => {
      const bytes = uploads.has(it.src) ? new Uint8Array(await uploads.get(it.src).arrayBuffer()) : await blobBytes(renames.get(it.src) || tree.get(it.src));
      if (RVKBuild.stripGps(bytes)) { uploads.set(it.src, new Blob([bytes], { type: 'image/jpeg' })); renames.delete(it.src); cleaned++; }
    }).then(() => { alert('Location removed from ' + cleaned + ' photo(s). Press Publish to save.'); if (!cleaned && !uploads.size && !removals.size) say('No location data found.'); });
  } });

  $('healthBody').replaceChildren(
    section('Speed: thumbnails', noThumb.length ? noThumb.length + ' photos load at full size in the grid. Thumbnails make the page much faster and look the same.' : 'All photos have thumbnails.', noThumb.length ? thumbs : null),
    section('Privacy: location data', 'Phone photos can carry the exact place they were taken. This removes it without changing the picture.', gps),
    section('Duplicate alt text', dup.length ? 'Give each photo its own description:' : 'None.', null, dup.map(link)),
    section('Files in IMAGES not shown in the gallery', unlisted.length ? 'Click one to add it:' : 'None.', null,
      unlisted.map(p => el('li', {}, el('button', { type: 'button', className: 'link', textContent: p, onclick: () => { $('healthBox').close(); openEditor(null, { existing: p }); } })))));
  $('healthBox').showModal();
}
$('health').onclick = healthCheck;
$('healthClose').onclick = () => $('healthBox').close();
showSaved();
})();
