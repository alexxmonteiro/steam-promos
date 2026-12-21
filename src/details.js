// Full game details (specs) for the side panel. Steam only: its store API returns them; the PSN deals list does not.
import * as cheerio from 'cheerio';

const TTL = 6 * 3600_000; // details rarely change: keep them for 6 hours
const MAX_ENTRIES = 500;
const cache = new Map();    // appid -> { at, data }
const inFlight = new Map(); // appid -> Promise (one request per game, even with many clicks)

// Steam sends HTML (<br>, <ul><li>...). The page shows plain text, so nothing from Steam is ever injected as HTML.
function toText(html) {
  if (!html) return '';
  const $ = cheerio.load(`<div>${html}</div>`, null, false);
  $('script, style').remove();
  $('br').replaceWith('\n');
  $('li').each((_, li) => { $(li).prepend('• '); if (!/\n\s*$/.test($(li).text())) $(li).append('\n'); }); // no blank line when the item already ends with <br>
  $('p, ul, h2, h3').each((_, node) => { $(node).append('\n'); });
  return $.root().text().replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const SYSTEMS = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };

async function fetchSteamDetails(id) {
  const url = new URL('https://store.steampowered.com/api/appdetails');
  url.search = new URLSearchParams({ appids: id, cc: process.env.STEAM_CC || 'br', l: process.env.STEAM_LANG || 'brazilian' });
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SteamPromos/1.0)' }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Steam respondeu HTTP ${response.status}`);
  const entry = (await response.json())?.[id];
  if (!entry?.success || !entry.data) throw new Error('A Steam não devolveu detalhes para este jogo');
  const d = entry.data;
  return {
    description: toText(d.short_description),
    releaseDate: d.release_date?.date || '',
    developers: d.developers || [],
    publishers: d.publishers || [],
    genres: (d.genres || []).map((g) => g.description),
    features: (d.categories || []).map((c) => c.description),
    platforms: Object.entries(d.platforms || {}).filter(([, on]) => on).map(([name]) => SYSTEMS[name] || name),
    languages: toText(d.supported_languages),
    metacritic: d.metacritic?.score ?? null,
    requirements: { minimum: toText(d.pc_requirements?.minimum), recommended: toText(d.pc_requirements?.recommended) },
  };
}

export function getSteamDetails(id) {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.data);
  if (inFlight.has(id)) return inFlight.get(id);
  const job = fetchSteamDetails(id)
    .then((data) => {
      cache.set(id, { at: Date.now(), data });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
      return data;
    })
    .finally(() => inFlight.delete(id));
  inFlight.set(id, job);
  return job;
}