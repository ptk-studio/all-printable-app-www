/* Generates one landing page per printable into docs/<slug>/index.html.
 *
 * The site itself stays buildless — this is a maintenance tool whose output is
 * committed, not a step in serving or deploying. Run it after editing the
 * registry or tools/landing-copy.js:
 *
 *   node tools/build-landing.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { SITE, DESC_MAX } from './site.mjs';
import { loadPresets, makerOf, proPresets } from './presets.mjs';

const require = createRequire(import.meta.url);
const copy = require('../tools/landing-copy.js');

/* The registry is a browser script; evaluate it against a minimal shim. */
const AP = {};
const sandbox = { window: { AP }, AP };
new Function('window', 'AP', readFileSync('docs/assets/js/registry.js', 'utf8'))(sandbox.window, AP);
const printables = sandbox.window.AP.PRINTABLES;
const categories = sandbox.window.AP.CATEGORIES;

const ALL_PRESETS = loadPresets();

/* The maker's own holiday engine, so a listed date is the date it prints. */
for (const file of ['docs/assets/js/core/util.js', 'docs/printables/calendar/holidays.js']) {
  new Function('window', 'AP', readFileSync(file, 'utf8'))(sandbox.window, AP);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* Read a PNG's dimensions from its IHDR so the <img> can carry width and
   height and the page does not shift as the image loads. */
function pngSize(path) {
  if (!existsSync(path)) return null;
  const b = readFileSync(path);
  if (b.length < 24 || b.readUInt32BE(12) !== 0x49484452) return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

/* "Also in <category>": up to 4 siblings, the same kind first. The kind is the
   id's last word (weekly-planner -> planner, 2027-january-calendar ->
   calendar), so a planner page lists the other planners before the calendars
   rather than four calendar pages. The sort is stable, so registry order holds
   within each kind. */
const kindOf = (p) => p.id.split('-').pop();

function related(entry) {
  const kind = kindOf(entry);
  return printables
    .filter((p) => p.cat === entry.cat && p.id !== entry.id && copy[p.id])
    .sort((a, b) => (kindOf(b) === kind) - (kindOf(a) === kind))
    .slice(0, 4);
}

/* The one string that becomes meta, og: and twitter: description.

   `intro` is the visible hero paragraph and may run as long as it earns;
   `desc` exists for the entries where that runs past what a description can
   hold. Both callers below go through here so the check and the page can never
   disagree about which string is being measured. */
/* DESC_MAX is imported from site.mjs: check-site-urls.mjs enforces the same
   number over the eight hand-written pages, and two copies of a limit that
   must agree eventually will not. */
const descriptionOf = (c) => (c.desc ?? c.intro).replace(/\s+/g, ' ');

/* The Pro presets a visitor would find inside this printable's maker. Named
   on the page rather than left to be discovered after paying — and only where
   they exist, so a landing page for a maker with none says nothing. */
function proBlock(entry, up) {
  const list = proPresets(ALL_PRESETS, makerOf(entry) || '');
  if (!list.length) return '';
  return `
  <section class="section">
    <div class="section-head">
      <h2>Pro presets in this maker</h2>
      <p>Set up and ready to print, included with
         <a href="${up}pro/">Pro</a>. Everything else on this page is free.</p>
    </div>
    <ul class="lp-points pro-list">
${list.map((p) => `      <li><b>${esc(p.name)}</b> ${esc(p.note)}</li>`).join('\n')}
    </ul>
  </section>`;
}

/* A seasonal section (all-printable-app-www#86, December 2026): one free preset
   in this printable's maker, deep-linked with ?preset=, and one honest line on
   what Pro adds to that particular sheet. Only on entries that carry `season`;
   take it off the entry when the season is over. */
function seasonBlock(c, maker, up) {
  const s = c.season;
  if (!s) return '';
  const href = s.preset ? `${maker.split('?')[0]}?preset=${s.preset}` : maker;
  return `
  <section class="section lp-season">
    <div class="section-head">
      <h2>${esc(s.h2)}</h2>
      <p>${esc(s.text)}</p>
    </div>
    <p class="lp-cta"><a class="btn btn-primary" href="${esc(href)}">${esc(s.cta)}</a>
       <span class="lp-free">Free, no sign-up</span></p>
    <p>${esc(s.pro)} <a href="${up}pro/">What Pro adds</a></p>
  </section>
`;
}

const LIST_HEADINGS = {
  US: 'United States federal holidays',
  GB: 'England and Wales bank holidays'
};

const longDate = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB',
  { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(',', '');

/* One row per holiday, on the day taken off. The following year is computed too
   because its 1 January can be observed on 31 December of this one. */
function holidayRows(country, year) {
  const rows = [];
  for (const y of [year, year + 1]) {
    const byName = new Map();
    for (const [key, holidays] of Object.entries(AP.holidays.forYear(y, { countries: [country] }))) {
      for (const h of holidays) {
        const name = h.name.replace(/ \(observed\)$/, '');
        const row = byName.get(name) ?? { name };
        row[h.observed ? 'off' : 'date'] = key;
        byName.set(name, row);
      }
    }
    for (const r of byName.values()) {
      const day = r.off ?? r.date;
      if (day.startsWith(`${year}-`)) rows.push({ ...r, day });
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day));
}

function holidayBlock(c) {
  const list = c.holidayList;
  if (!list) return '';
  const tables = list.countries.map((id) => `
    <h3>${esc(LIST_HEADINGS[id])}, ${list.year}</h3>
    <table class="lp-specs">
      ${holidayRows(id, list.year).map((r) => `<tr><th>${esc(r.name)}</th><td>${esc(longDate(r.day))}${
        r.off && r.date ? esc(` (observed; the holiday is ${longDate(r.date)}${
          r.date.startsWith(`${list.year}-`) ? '' : ` ${r.date.slice(0, 4)}`})`)
          : r.off ? ' (observed)' : ''}</td></tr>`).join('\n      ')}
    </table>`).join('');
  return `
  <section class="section">
    <h2>${list.year} public holidays: US and UK</h2>${tables}
    <p>${esc(list.note)}</p>
  </section>
`;
}

function page(entry, c) {
  /* The home page no longer lists every printable, so the crumb and the nav
     point at the category's own page rather than an anchor on the home page. */
  const cat = categories.find((x) => x.id === entry.cat) || {};
  const catName = cat.label || '';
  const maker = '../' + entry.href;
  /* No brand suffix. ` · All Printable` cost 16 of the ~60 characters a result
     shows and bought nothing: nobody searches the brand, and og:site_name
     already carries it for the share cards. Eighteen of the 41 titles were over
     length and seven of them were over only because of this (#53). */
  /* `title`, `meta` and `heading` override what a result, a share card and the
     H1 say. The lead paragraph and the structured data keep `h1` and `desc`. */
  const title = c.title ?? `${c.h1} — free, true to size`;
  const shareTitle = c.shareTitle ?? c.title ?? c.h1;
  const desc = descriptionOf(c);
  const meta = c.meta ?? desc;
  const shot = pngSize(`docs/assets/previews/${entry.id}.png`);
  const shotUrl = `${SITE}/assets/previews/${entry.id}.png`;

  /* The questions have been in the page's HTML since the landing pages existed
     and nothing ever said they were questions. A second block rather than an
     @graph, and after the WebApplication one, because check-site-urls.mjs reads
     the *first* ld+json block on a page for its description — a habit worth not
     breaking from here even though it only inspects the hand-written eight. */
  const faqld = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: c.faq.map(([q, a]) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a }
    }))
  };

  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: c.h1,
    applicationCategory: 'DesignApplication',
    operatingSystem: 'Any',
    url: `${SITE}/${entry.id}/`,
    description: desc.slice(0, 300),
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    ...(shot ? { image: shotUrl } : {})
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(meta)}">
<link rel="canonical" href="${SITE}/${entry.id}/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="All Printable">
<meta property="og:title" content="${esc(shareTitle)}">
<meta property="og:description" content="${esc(meta)}">
<meta property="og:url" content="${SITE}/${entry.id}/">
${shot ? `<meta property="og:image" content="${shotUrl}">
<meta property="og:image:width" content="${shot.w}">
<meta property="og:image:height" content="${shot.h}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${shotUrl}">` : '<meta name="twitter:card" content="summary">'}
<meta name="twitter:title" content="${esc(shareTitle)}">
<meta name="twitter:description" content="${esc(meta)}">
<link rel="stylesheet" href="../assets/css/base.css">
<link rel="stylesheet" href="../assets/css/home.css">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect x='3' y='6' width='26' height='23' rx='3' fill='none' stroke='%23b4472e' stroke-width='2.5'/><path d='M3 13h26' stroke='%23b4472e' stroke-width='2.5'/><path d='M10 3v6M22 3v6' stroke='%23b4472e' stroke-width='2.5' stroke-linecap='round'/></svg>">
<script type="application/ld+json">${JSON.stringify(jsonld)}</script>
<script type="application/ld+json">${JSON.stringify(faqld)}</script>
</head>
<body>

<header class="site-header">
  <a class="brand" href="../"><span class="brand-mark"></span> All Printable</a>
  <nav class="nav"><a href="../">All printables</a>${
    cat.slug ? `<a href="../${cat.slug}/">${esc(cat.label)}</a>` : ''}</nav>
  <span class="spacer"></span>
  <a class="btn btn-sm btn-primary" href="${esc(maker)}">Open the maker</a>
</header>

<div class="wrap lp">
  <nav class="lp-crumbs" aria-label="Breadcrumb">
    <a href="../">All printables</a> <span>/</span>
    <a href="../${esc(cat.slug || '')}/">${esc(catName)}</a>
  </nav>

  <div class="lp-hero">
    <div class="lp-hero-copy">
      <h1>${esc(c.heading ?? c.h1)}</h1>
      <p class="lp-intro">${esc(c.intro)}</p>
      <p class="lp-cta">
        <a class="btn btn-primary" href="${esc(maker)}">Open the maker</a>
        <span class="lp-free">Free · no sign-up · nothing uploaded</span>
      </p>
    </div>
    ${shot ? `<figure class="lp-shot">
      <a href="${esc(maker)}"><img src="../assets/previews/${entry.id}.png"
        width="${shot.w}" height="${shot.h}" loading="lazy" decoding="async"
        alt="A ${esc(c.h1.replace(/^Printable /i, '').toLowerCase())} sheet made with this generator"></a>
      <figcaption>An actual sheet from the maker, not a mock-up</figcaption>
    </figure>` : ''}
  </div>

  <section class="lp-cols">
    <div>
      <h2>What you can change</h2>
      <ul class="lp-points">
        ${c.points.map((p) => `<li>${esc(p)}</li>`).join('\n        ')}
      </ul>
    </div>
    <div>
      <h2>At a glance</h2>
      <table class="lp-specs">
        ${c.specs.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('\n        ')}
      </table>
    </div>
  </section>
${holidayBlock(c)}${seasonBlock(c, maker, '../')}
  <section class="lp-print">
    <h2>Printing it correctly</h2>
    <p>Choose <b>Print</b>, then pick <b>Save as PDF</b> as the destination if you want a file.
       Set scale to <b>100%</b> and margins to <b>None</b> — the sheet already carries its exact
       paper size, so the browser must not rescale it. Anything else and the dimensions you
       chose are no longer the dimensions on the page.</p>
  </section>

  <section class="lp-faq">
    <h2>Questions</h2>
    ${c.faq.map(([q, a]) => `<div><h3>${esc(q)}</h3><p>${esc(a)}</p></div>`).join('\n    ')}
  </section>

  ${proBlock(entry, '../')}

  ${related(entry).length ? `<section class="lp-related">
    <h2>Also in ${esc(catName.toLowerCase())}</h2>
    <div class="lp-links">
      ${related(entry).map((p) => `<a href="../${esc(p.id)}/">${esc(p.name)}</a>`).join('\n      ')}
    </div>
  </section>` : ''}

  ${c.also ? `<p>${esc(c.also.lead)}: ${c.also.links.map(([id, text]) =>
    `<a href="../${esc(id)}/">${esc(text)}</a>`).join(' · ')}</p>

  ` : ''}<p class="lp-cta lp-cta-end">
    <a class="btn btn-primary" href="${esc(maker)}">Open the maker</a>
  </p>
</div>

<footer class="site-footer">
  <div class="wrap">
    <div class="row-wrap">
      <span>All Printable — printable generators that respect the paper.</span>
      <span class="spacer"></span>
      <a href="../">All printables</a>
      <a href="../privacy/">Privacy</a>
      <a href="https://ptk-studio.com/" target="_blank" rel="noopener noreferrer">Made by PTK Studio</a>
    </div>
  </div>
</footer>

<!-- These pages are the site's search entry points, so leaving them unmeasured
     meant not seeing arrivals at all — only the visitors who got as far as a
     maker. Same opt-in gate as everywhere else: nothing loads until someone
     agrees. The name is prefixed rather than reusing the printable's id, so a
     landing view is never confused with a maker session. -->
<script src="../assets/js/core/analytics.js"></script>
<script>AP.analytics.init('landing:${entry.id}');</script>

<script src="https://api.88eggs.com/feedback/widget.js?v=2" data-key="fk_P-rM6_5_qJgO6UldBDZ9r1uh" async></script>
</body>
</html>
`;
}

/* Descriptions are checked before a single file is written, and the build stops
   rather than shipping a shortened one.

   This used to slice at 200 — three times, silently — so an entry whose copy
   ran long produced a page whose description stopped mid-word, and the build
   said `landing pages written: 26` either way. Ten of the 26 shipped that way
   for as long as the copy existed (#31). `slice` does not complain, so nothing
   in this tool ever knew.

   Two shapes deliberately avoided, both of which this repo has spent #24, #26,
   #28 and #32 removing from its other tool:

   - It collects every offender rather than throwing on the first, so a run
     that has three problems reports three.
   - It runs as its own pass before the write loop, so a failing build leaves
     docs/ untouched rather than half-regenerated — and leaves stdout empty,
     since nothing has been printed yet.

   To exercise this you have to delete a `desc`: by construction no entry
   triggers it naturally any more. */
const overLong = [];
for (const entry of printables) {
  const c = copy[entry.id];
  if (!c || entry.status !== 'live' || !entry.href) continue;
  const n = Math.max(descriptionOf(c).length, (c.meta ?? '').length);
  if (n > DESC_MAX) overLong.push({ id: entry.id, n });
}
if (overLong.length) {
  console.error(`build-landing: ${overLong.length} description(s) over ${DESC_MAX} characters.`);
  for (const { id, n } of overLong) {
    console.error(`  ${id}: ${n} (${n - DESC_MAX} over) — give it a shorter 'desc' in tools/landing-copy.js`);
  }
  console.error('build-landing: nothing written.');
  process.exit(1);
}

let made = 0, skipped = [];
for (const entry of printables) {
  const c = copy[entry.id];
  if (!c) { skipped.push(entry.id); continue; }
  if (entry.status !== 'live' || !entry.href) { skipped.push(entry.id); continue; }
  mkdirSync(`docs/${entry.id}`, { recursive: true });
  writeFileSync(`docs/${entry.id}/index.html`, page(entry, c));
  made++;
}

/* Sitemap covers the home page, the six category pages, the makers, /pro/ and
   every landing page.

   /pro/ is the subscription page, and it was missing here until 2026-09-03. It
   is worth understanding why, because the shape of this list invites the same
   omission again: everything else below is derived — the categories from
   categories.json, the landing pages from printables.json — so those cannot be
   forgotten. The makers and /pro/ are the two hand-written parts of the site,
   and a hand-written page reaches the sitemap only because someone remembered
   to type it. The makers were typed as a group; /pro/ arrived alone and was
   not.

   Nothing outside the site links to /pro/, so the sitemap was the only route a
   crawler had to it, and it was absent for as long as the page has existed.

   tools/check-site-urls.mjs now fails when a hand-written page under docs/ is
   missing from this list, so the next one cannot be dropped in silence. */
const makers = ['calendar', 'paper', 'tracker', 'cards', 'puzzles', 'forms', 'worksheets'];
const urls = [
  { loc: `${SITE}/`, pri: '1.0' },
  ...categories.map((c) => ({ loc: `${SITE}/${c.slug}/`, pri: '0.8' })),
  ...makers.map((m) => ({ loc: `${SITE}/printables/${m}/`, pri: '0.7' })),
  /* Above the makers and the landing pages: it is the one page on the site
     that asks for money, and the only page serving paid subscriptions. */
  { loc: `${SITE}/pro/`, pri: '0.9' },
  /* The privacy page (88eggs-backend#341 step 6, 2026-11-17): hand-written like /pro/. */
  { loc: `${SITE}/privacy/`, pri: '0.3' },
  ...printables.filter((p) => copy[p.id] && p.status === 'live')
    .map((p) => ({ loc: `${SITE}/${p.id}/`, pri: '0.9' }))
];
writeFileSync('docs/sitemap.xml',
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  urls.map((u) => `  <url><loc>${u.loc}</loc><changefreq>monthly</changefreq><priority>${u.pri}</priority></url>`).join('\n') +
  '\n</urlset>\n');

console.log(`landing pages written: ${made}`);
console.log(`sitemap urls: ${urls.length}`);
if (skipped.length) console.log(`skipped (no copy or not live): ${skipped.join(', ')}`);
