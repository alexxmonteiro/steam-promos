import 'dotenv/config';
import express from 'express';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { collectSteamDeals } from './src/scraper.js';
import { collectPsnDeals } from './src/psn.js';
import { compareWithHistory, notify } from './src/history.js';
import { samples } from './src/fallback.js';
import { getSteamDetails } from './src/details.js';

// ---- config ----
const PORT = Number(process.env.PORT) || 3000;
const CACHE_TTL = (Number(process.env.CACHE_MINUTES) || 60) * 60_000;
const DATA_DIR = process.env.DATA_DIR || 'data';
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const collectors = { steam: collectSteamDeals, psn: collectPsnDeals };

// ---- state: one cache per store ----
const state = Object.fromEntries(Object.keys(collectors).map((s) =>
  [s, { cache: null, error: null, inFlight: null, lastAttempt: 0 }]));
let payload = null; // the API answer (JSON + gzip + ETag), rebuilt only when some store changes

// Last good collection is saved to disk and loaded on startup, so the first visit never waits for the stores.
const snapshotFile = (store) => `${DATA_DIR}/snapshot-${store}.json`;
async function loadSnapshots() {
  for (const store of Object.keys(collectors)) {
    try { state[store].cache = JSON.parse(await readFile(snapshotFile(store), 'utf8')); } catch { /* no snapshot yet */ }
  }
}
async function saveSnapshot(store, cache) {
  try { await mkdir(DATA_DIR, { recursive: true }); await writeFile(snapshotFile(store), JSON.stringify(cache)); }
  catch (error) { console.error('Snapshot não salvo:', error.message); }
}

// ---- collection ----
async function refreshStore(store, force) {
  const s = state[store];
  const age = Date.now() - s.lastAttempt;
  // at least 30 s between manual refreshes, to avoid overloading the stores
  if (!s.inFlight && (age > CACHE_TTL || (force && age > 30_000))) {
    s.lastAttempt = Date.now();
    s.inFlight = collectors[store]()
      .then(async (list) => {
        for (const game of list) { game.store = store; game.platforms ??= ['PC']; }
        const changes = await compareWithHistory(store, list);
        s.cache = { games: list, updatedAt: new Date().toISOString() };
        s.error = null;
        saveSnapshot(store, s.cache);
        await notify(store, changes);
      })
      .catch((error) => { s.error = error.message; console.error(`Falha na coleta (${store}):`, error.message); })
      .finally(() => { s.inFlight = null; payload = null; });
  }
  // with data already cached, answer right away and let the collection finish in the background
  if (!s.cache || force) await s.inFlight;
}
const refreshAll = (force) => Promise.all(Object.keys(collectors).map((store) => refreshStore(store, force)));

// ---- API payload: only the fields the page uses, compressed once ----
const slim = ({ id, title, discount, finalPrice, originalText, finalText, cover, thumbnail, platforms, store, status, url, categories }) =>
  ({ id, title, discount, finalPrice, originalText, finalText, cover, thumbnail, platforms, store, status, url, categories });

function buildPayload() {
  const stores = {};
  let games = [];
  for (const [store, s] of Object.entries(state)) {
    stores[store] = { source: s.cache ? (s.error ? 'cache' : 'ok') : 'no-data', updatedAt: s.cache?.updatedAt ?? null, error: s.error };
    games = games.concat(s.cache?.games ?? (store === 'steam' ? samples.map((g) => ({ ...g, store: 'steam', platforms: ['PC'] })) : []));
  }
  // genres for the page's select: every category with its game count, plus "Outros" for games without one
  const counts = new Map();
  let withoutGenre = 0;
  for (const game of games) {
    if (game.categories?.length) for (const name of game.categories) counts.set(name, (counts.get(name) || 0) + 1);
    else withoutGenre++;
  }
  const genres = [...counts].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
  if (withoutGenre) genres.push({ name: 'Outros', count: withoutGenre });
  const body = JSON.stringify({ stores, minDiscount: Number(process.env.MIN_DISCOUNT) || 0, genres, games: games.map(slim) });
  return { body, gzip: gzipSync(body), etag: `"${createHash('sha1').update(body).digest('base64url').slice(0, 20)}"` };
}

// ---- app ----
const app = express();
app.disable('x-powered-by');

app.get('/api/deals', async (req, res) => {
  await refreshAll(req.query.refresh === '1');
  payload ??= buildPayload();
  res.set({ 'Content-Type': 'application/json; charset=utf-8', ETag: payload.etag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' });
  if (req.fresh) return res.sendStatus(304); // the browser already has this exact answer
  if (req.acceptsEncodings('gzip')) { res.set('Content-Encoding', 'gzip'); return res.send(payload.gzip); }
  res.send(payload.body);
});

// specs of one Steam game for the side panel (fetched on demand, cached for 6 hours)
app.get('/api/details/steam/:id', async (req, res) => {
  if (!/^\d{1,10}$/.test(req.params.id)) return res.sendStatus(400);
  try {
    res.set('Cache-Control', 'public, max-age=3600').json(await getSteamDetails(req.params.id));
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

// called by GitHub Actions: wakes the server up and forces a collection
app.post('/api/refresh', async (req, res) => {
  if (!process.env.CRON_TOKEN || req.get('authorization') !== `Bearer ${process.env.CRON_TOKEN}`) return res.sendStatus(401);
  await refreshAll(true);
  res.json({ ok: true, stores: Object.fromEntries(Object.entries(state).map(([s, v]) => [s, v.error ?? 'ok'])) });
});

// store images rarely change: one week in cache. Icons, html, css and js are revalidated (ETag) so updates show up at once
app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res, file) => res.setHeader('Cache-Control',
    /[\\/]img[\\/]/.test(file) && !/(favicon|apple-touch-icon|steam_promos_logo)/.test(file) ? 'public, max-age=604800' : 'no-cache'),
}));
app.get('/favicon.ico', (req, res) => res.sendFile(`${PUBLIC_DIR}img/favicon.ico`, { cacheControl: false, headers: { 'Cache-Control': 'no-cache' } }));

await loadSnapshots();
app.listen(PORT, () => console.log(`Abra http://localhost:${PORT}`));
refreshAll(false).catch(() => {}); // warm-up: starts collecting right away, before the first visitor