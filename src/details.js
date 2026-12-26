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
    name: d.name || '',
    headerImage: d.header_image || '', // the banner exactly as Steam publishes it today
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

// one cache and one in-flight table for everything: a game is fetched once, however many clicks or bundles ask for it
function cached(key, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.data);
  if (inFlight.has(key)) return inFlight.get(key);
  const job = loader()
    .then((data) => {
      cache.set(key, { at: Date.now(), data });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
      return data;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

export const getSteamDetails = (id) => cached(id, () => fetchSteamDetails(id));

// ----- bundles that include a game: read from the game's own store page -----
// (Steam no longer lists bundles in its search, but every game page shows the bundles it belongs to)
const AGE_COOKIES = 'birthtime=-2208988799; lastagecheckage=1-0-1900; mature_content=1; wants_mature_content=1';
const MAX_BUNDLES = 100; // every bundle of the page; the limit only protects against a broken page
const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
// "Comprar Pacote X" -> "Pacote X"; the heading also carries a label and a help mark: "Pacote X CONJUNTO (?)" -> "Pacote X"
const bundleTitle = (text) => clean(text).replace(/^(comprar|buy|adicionar|purchase)\s+/i, '').replace(/\s*(?:conjunto|bundle|pacote)?\s*\(\?\)\s*$/i, '');
function headingText(scope) {
  const heading = scope.find('h1, h2').first().clone();
  heading.find('.package_help, .game_area_details_specifics, .bundle_label, [class*="help"], [class*="specifics"]').remove();
  return heading.text();
}

// exported for tests: store page HTML -> bundles (discounted first)
export function parseBundles(html) {
  const $ = cheerio.load(html);
  const found = new Map();
  $('[data-ds-bundleid]').each((_, node) => {
    const id = $(node).attr('data-ds-bundleid');
    if (!/^\d+$/.test(id) || found.has(id)) return;
    const closest = $(node).closest('.game_area_purchase_game_wrapper, .game_area_purchase_game');
    const scope = closest.length ? closest : $(node);

    let data = {};
    try { data = JSON.parse($(node).attr('data-ds-bundle-data') || scope.attr('data-ds-bundle-data') || '{}'); } catch { /* attribute is optional */ }
    const games = new Set((data.m_rgItems || []).flatMap((item) => item.m_rgIncludedAppIDs || [])).size;

    const discount = Number(clean(scope.find('.discount_pct').first().text()).replace(/\D/g, '')) || 0;
    found.set(id, {
      id,
      name: bundleTitle(headingText(scope)) || `Bundle ${id}`,
      url: `https://store.steampowered.com/bundle/${id}/`,
      discount,
      originalText: discount ? clean(scope.find('.discount_original_price').first().text()) : '',
      finalText: clean(scope.find('.discount_final_price').first().text()) || clean(scope.find('.game_purchase_price').first().text()),
      games,
    });
  });
  return [...found.values()].sort((a, b) => b.discount - a.discount).slice(0, MAX_BUNDLES);
}

async function fetchBundlesForApp(id) {
  const url = new URL(`https://store.steampowered.com/app/${id}/`);
  url.search = new URLSearchParams({ cc: process.env.STEAM_CC || 'br', l: process.env.STEAM_LANG || 'brazilian' });
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SteamPromos/1.0)', Cookie: AGE_COOKIES }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Steam respondeu HTTP ${response.status}`);
  return parseBundles(await response.text());
}

export const getSteamBundlesForApp = (id) => cached(`bundles-${id}`, () => fetchBundlesForApp(id));