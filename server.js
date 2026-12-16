import 'dotenv/config';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { collectSteamDeals } from './src/scraper.js';
import { collectPsnDeals } from './src/psn.js';
import { compareWithHistory, notify } from './src/history.js';
import { samples } from './src/fallback.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const CACHE_TTL = (Number(process.env.CACHE_MINUTES) || 60) * 60_000;
const collectors = { steam: collectSteamDeals, psn: collectPsnDeals };
const state = Object.fromEntries(Object.keys(collectors).map((s) =>
  [s, { cache: null, error: null, inFlight: null, lastAttempt: 0 }]));

async function refreshStore(store, force) {
  const s = state[store];
  const age = Date.now() - s.lastAttempt;
  // at least 30 s between manual refreshes, to avoid overloading the stores
  if (!s.inFlight && (age > CACHE_TTL || (force && age > 30_000))) {
    s.lastAttempt = Date.now();
    s.inFlight = collectors[store]()
      .then(async (list) => {
        for (const g of list) { g.store = store; g.platforms ??= ['PC']; }
        const changes = await compareWithHistory(store, list);
        s.cache = { games: list, updatedAt: new Date().toISOString() };
        s.error = null;
        await notify(store, changes);
      })
      .catch((error) => { s.error = error.message; console.error(`Falha na coleta (${store}):`, error.message); })
      .finally(() => { s.inFlight = null; });
  }
  // with data already cached, answer right away and let the collection finish in the background
  if (!s.cache || force) await s.inFlight;
}

async function getDeals(force) {
  await Promise.all(Object.keys(collectors).map((s) => refreshStore(s, force)));
  const stores = {};
  let games = [];
  for (const [store, s] of Object.entries(state)) {
    stores[store] = { source: s.cache ? (s.error ? 'cache' : 'ok') : 'no-data', updatedAt: s.cache?.updatedAt ?? null, error: s.error };
    games = games.concat(s.cache?.games ?? (store === 'steam' ? samples.map((g) => ({ ...g, store: 'steam', platforms: ['PC'] })) : []));
  }
  return { stores, minDiscount: Number(process.env.MIN_DISCOUNT) || 0, games };
}

app.use(express.static(fileURLToPath(new URL('./public', import.meta.url))));
app.get('/api/deals', async (req, res) => res.json(await getDeals(req.query.refresh === '1')));

// called by GitHub Actions: wakes the server up and forces a collection
app.post('/api/refresh', async (req, res) => {
  if (!process.env.CRON_TOKEN || req.get('authorization') !== `Bearer ${process.env.CRON_TOKEN}`) return res.sendStatus(401);
  await getDeals(true);
  res.json({ ok: true, stores: Object.fromEntries(Object.entries(state).map(([s, v]) => [s, v.error ?? 'ok'])) });
});

app.listen(PORT, () => console.log(`Abra http://localhost:${PORT}`));