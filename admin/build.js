/* Shared site generator. Used by BOTH the admin panel (browser) and the GitHub Action (Node),
   so index.html, sitemap.xml and llms files are always produced the same way. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RVKBuild = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SITE = 'https://rvk-adventurer.github.io/';
  const STATIC_EAGER = 12;

  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const unesc = s => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
  const url = p => p.split('/').map(encodeURIComponent).join('/');
  const abs = p => SITE + url(p);
  const json = o => JSON.stringify(o).replace(/</g, '\\u003c');
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();

  function between(text, start, end, body) {
    const a = text.indexOf(start), b = text.indexOf(end);
    if (a < 0 || b < a) throw new Error('index.html is missing the marker "' + start + '". Restore the latest index.html before publishing.');
    return text.slice(0, a + start.length) + '\n' + body + '\n' + text.slice(b);
  }

  function tile(it, i) {
    let srcset = '';
    if (it.thumb && it.w && it.tw && it.w > it.tw) {
      srcset = ` srcset="${url(it.thumb)} ${it.tw}w, ${url(it.src)} ${it.w}w" sizes="(max-width: 480px) 33vw, 240px"`;
    }
    const size = it.w && it.h ? ` width="${it.w}" height="${it.h}"` : '';
    return `      <div class="gallery-item" role="listitem" tabindex="0" aria-label="${esc(it.label || it.alt)}" data-index="${i}">\n` +
      `        <img src="${url(it.src)}"${srcset}${size} alt="${esc(it.alt)}" loading="${i < STATIC_EAGER ? 'eager' : 'lazy'}" decoding="async" />\n` +
      `      </div>`;
  }

  function jsonLd(data) {
    const p = data.person, personId = SITE + '#person';
    const images = data.items.map(it => {
      const o = {
        '@type': 'ImageObject', contentUrl: abs(it.src), name: clean(it.caption),
        caption: clean(it.alt), creditText: p.name, copyrightNotice: '© ' + p.name,
        creator: { '@id': personId }
      };
      if (it.thumb) o.thumbnailUrl = abs(it.thumb);
      if (it.description) o.description = clean(it.description);
      if (it.w) { o.width = it.w; o.height = it.h; }
      return o;
    });
    const graph = [
      { '@type': 'WebSite', '@id': SITE + '#website', url: SITE, name: 'RVK Adventurer Gallery',
        alternateName: p.alternateName, inLanguage: ['en', 'ta'], publisher: { '@id': personId } },
      Object.assign({ '@type': 'Person', '@id': personId, url: SITE, image: SITE + 'LOGO/RVK-ADVENTURER.png' }, p),
      { '@type': ['ImageGallery', 'ProfilePage'], '@id': SITE + '#gallery', url: SITE,
        name: "RVK Adventurer's Gallery", description: data.description, dateModified: data.updated,
        isPartOf: { '@id': SITE + '#website' }, mainEntity: { '@id': personId }, about: { '@id': personId },
        associatedMedia: images }
    ];
    return '<script type="application/ld+json">' + json({ '@context': 'https://schema.org', '@graph': graph }) + '</script>';
  }

  function buildIndex(index, data) {
    let out = between(index, '<!-- RVK:GRID:START -->', '<!-- RVK:GRID:END -->', data.items.map(tile).join('\n'));
    const js = 'const GALLERY_IMAGES = [\n' + data.items.map(it =>
      json({ src: url(it.src), caption: clean(it.caption), alt: it.alt })).join(',\n') + '\n];';
    out = between(out, '/* RVK:DATA:START */', '/* RVK:DATA:END */', js);
    return between(out, '<!-- RVK:JSONLD:START -->', '<!-- RVK:JSONLD:END -->', jsonLd(data));
  }

  function buildSitemap(data) {
    const imgs = data.items.slice(0, 1000).map(it =>
      `    <image:image><image:loc>${esc(abs(it.src))}</image:loc></image:image>`).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
      `  <url>\n    <loc>${SITE}</loc>\n    <lastmod>${data.updated}</lastmod>\n${imgs}\n  </url>\n</urlset>\n`;
  }

  /* Text for llms files is read from the live page, so editing the page updates them too. */
  function pageFacts(index) {
    const pick = re => { const m = index.match(re); return m ? unesc(m[1]) : ''; };
    const links = [...index.matchAll(/<a href="([^"]+)"[^>]*class="social-item">([\s\S]*?)<\/a>/g)]
      .map(m => [unesc(m[2].replace(/<svg[\s\S]*?<\/svg>/g, '')), m[1]]);
    const block = index.match(/<ul class="connect-list">([\s\S]*?)<\/ul>/);
    const services = block ? [...block[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => unesc(m[1])) : [];
    return {
      title: pick(/<h1[^>]*>([\s\S]*?)<\/h1>/), tagline: pick(/class="hero-eyebrow">([\s\S]*?)<\//),
      about: pick(/class="hero-sub">([\s\S]*?)<\/p>/), summary: pick(/<meta name="description" content="([^"]*)"/),
      links, services
    };
  }

  function buildLlms(index, data, full) {
    const f = pageFacts(index), p = data.person;
    let out = `# ${f.title}\n\n> ${f.summary}\n\n${f.about}\n\n` +
      `- Name: ${p.name} (also known as ${p.alternateName})\n- Roles: ${p.jobTitle.join(', ')}\n` +
      `- Based in: ${p.homeLocation.address.addressLocality}, ${p.homeLocation.address.addressRegion}, India\n` +
      `- Photos in gallery: ${data.items.length}\n- Last updated: ${data.updated}\n\n` +
      `## Pages\n\n- [Photo gallery](${SITE}): the full portfolio\n- [Sitemap](${SITE}sitemap.xml): page and image URLs\n` +
      `- [Full photo list](${SITE}llms-full.txt): every photo with caption and description\n\n` +
      `## Profiles and contact\n\n` + f.links.map(l => `- [${l[0]}](${l[1]})`).join('\n') +
      `\n\n## Open to\n\n` + f.services.map(s => '- ' + s).join('\n') + '\n';
    if (full) {
      out += '\n## Photos\n\n' + data.items.map(it => {
        const extra = clean(it.description);
        return `- [${clean(it.caption).replace(/[\[\]]/g, '')}](${abs(it.src)}): ${clean(it.alt)}${extra ? ' ' + extra : ''}`;
      }).join('\n') + '\n';
    }
    return out;
  }

  function buildAll(index, data) {
    const html = buildIndex(index, data);
    return {
      'index.html': html,
      'sitemap.xml': buildSitemap(data),
      'llms.txt': buildLlms(html, data, false),
      'llms-full.txt': buildLlms(html, data, true)
    };
  }

  /* Removes GPS location from a JPEG without re-compressing the picture. Returns true if something was removed. */
  function stripGps(buf) {
    const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (buf.length < 4 || v.getUint16(0) !== 0xFFD8) return false;
    let p = 2, found = false;
    while (p + 4 <= buf.length && buf[p] === 0xFF) {
      const marker = buf[p + 1], len = v.getUint16(p + 2);
      if (marker === 0xDA) break;
      if (marker === 0xE1 && v.getUint32(p + 4) === 0x45786966) {
        const t = p + 10, end = Math.min(p + 2 + len, buf.length), le = v.getUint16(t) === 0x4949;
        const u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
        const sizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
        const ifd = t + u32(t + 4);
        for (let i = 0; ifd + 2 <= end && i < u16(ifd); i++) {
          const e = ifd + 2 + i * 12;
          if (e + 12 > end || u16(e) !== 0x8825) continue;
          const g = t + u32(e + 8);
          if (g + 2 > end) continue;
          const n = u16(g);
          for (let k = 0; k < n; k++) {
            const x = g + 2 + k * 12;
            if (x + 12 > end) break;
            const bytes = (sizes[u16(x + 2)] || 0) * u32(x + 4);
            if (bytes > 4) { const d = t + u32(x + 8); if (d + bytes <= end) buf.fill(0, d, d + bytes); }
            buf.fill(0, x, x + 12);
          }
          if (n) { v.setUint16(g, 0, le); found = true; }
        }
      }
      p += 2 + len;
    }
    return found;
  }

  return { SITE, buildAll, stripGps };
});
