// Steam bundles. Steam removed them from the store search, so this is the second source:
// the (unofficial) IStoreQueryService API, which needs a Steam Web API key (STEAM_API_KEY).
// It lists bundles; the discount filter is applied here.
//
// Lesson from a real run: with only `include_bundles: true` the API still returned games (358,260 items). Every
// other type has to be switched off explicitly, and the answer is checked so a wrong filter can never flood the list.
import { steamCategories } from './categories.js';

const API = 'https://api.steampowered.com/IStoreQueryService/Query/v1/';
const PAGE = 1000; // the API returns up to 1000 items per request
const MAX_REQUESTS = Number(process.env.STEAM_BUNDLES_MAX_REQUESTS) || 30; // 30 requests = 30,000 bundles
const ASSET_BASE = 'https://shared.cloudflare.steamstatic.com/store_item_assets/';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const money = (value) => (process.env.STEAM_CC || 'br') === 'br'
  ? value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : value.toFixed(2);
const asset = (assets, name) => (assets?.asset_url_format && assets[name]
  ? ASSET_BASE + assets.asset_url_format.replace('${FILENAME}', assets[name]) : '');

const OTHER_TYPES_OFF = { include_apps: false, include_packages: false, include_games: false, include_demos: false, include_mods: false,
  include_dlc: false, include_software: false, include_video: false, include_hardware: false, include_series: false, include_music: false };

// the request: bundles only (also used by `npm run check:bundles`)
export const bundleQuery = (start, count = PAGE) => ({
  query: { start, count, sort: 20, filter: { released_only: true, type_filters: { ...OTHER_TYPES_OFF, include_bundles: true } } },
  context: { country_code: (process.env.STEAM_CC || 'br').toUpperCase() },
  data_request: { include_basic_info: true, include_assets: true, include_all_purchase_options: true, include_included_items: true, include_tag_count: 20 },
});

// is this API item a bundle? (the API also describes apps, packages, creators...)
export const isBundleItem = (item) => item?.item_type === 2 || /^bundle\//.test(item?.store_url_path || '') || !!item?.best_purchase_option?.bundleid;

// the price block: Steam sends it as `best_purchase_option`, or inside `purchase_options`
const priceOption = (item) => item.best_purchase_option
  ?? (item.purchase_options || []).find((o) => Number(o.discount_pct) > 0) ?? item.purchase_options?.[0];

// ids of the games inside the bundle, wherever this API version puts them
function includedAppIds(item) {
  const fromItems = (item.included_items?.included_apps || []).map((a) => (typeof a === 'object' ? a.appid ?? a.id : a));
  return [...new Set([...(item.included_appids || []), ...(item.included_items?.included_appids || []), ...fromItems]
    .filter((id) => id != null).map(String))];
}

// one API item -> the same shape as a game of the list (null when it is not a discounted bundle)
export function bundleFromApiItem(item) {
  if (!isBundleItem(item)) return null; // never turn an app into a "bundle"
  const option = priceOption(item);
  const discount = Number(option?.discount_pct) || 0;
  const original = Number(option?.original_price_in_cents) / 100;
  const final = Number(option?.final_price_in_cents) / 100;
  const id = String(item.store_url_path || '').match(/^bundle\/(\d+)/)?.[1] ?? option?.bundleid ?? item.id;
  if (!id || !item.name || !discount || !(original > 0) || !(final >= 0)) return null;

  const apps = includedAppIds(item);
  const tagIds = (item.tagids ?? (item.tags || []).map((tag) => tag.tagid)).map(Number);
  const thumbnail = asset(item.assets, 'small_capsule');
  return {
    id: `bundle-${id}`, title: item.name, type: 'bundle', apps, categories: steamCategories(tagIds),
    discount, originalPrice: original, finalPrice: final,
    originalText: option.formatted_original_price || money(original),
    finalText: option.formatted_final_price || money(final),
    // a bundle borrows the art of its first game; the bundle's own assets are the fallback
    cover: apps[0] ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${apps[0]}/header.jpg` : asset(item.assets, 'header') || thumbnail,
    thumbnail,
    url: `https://store.steampowered.com/bundle/${id}/`,
  };
}

export async function fetchBundlesFromApi(key) {
  const bundles = new Map();
  for (let request = 0, start = 0; request < MAX_REQUESTS; request++) {
    const url = new URL(API);
    url.search = new URLSearchParams({ key, input_json: JSON.stringify(bundleQuery(start)) });
    const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SteamPromos/1.0)' }, signal: AbortSignal.timeout(30_000) });
    // the message never includes the URL, so the key cannot leak into logs
    if (!response.ok) throw new Error(`API da Steam respondeu HTTP ${response.status}${[401, 403].includes(response.status) ? ' (confira a STEAM_API_KEY)' : ''}`);
    const body = (await response.json())?.response ?? {};
    const items = body.store_items ?? [];
    // safety: a first page with no bundle at all means the type filter was ignored; stop instead of walking through every game
    if (request === 0 && items.length && !items.some(isBundleItem)) {
      throw new Error(`a API devolveu ${body.metadata?.total_matching_records ?? items.length} itens que não são bundles (filtro de tipo ignorado); rode "npm run check:bundles"`);
    }
    for (const item of items) { const bundle = bundleFromApiItem(item); if (bundle) bundles.set(bundle.id, bundle); }
    start += PAGE;
    const total = Number(body.metadata?.total_matching_records) || 0;
    if (items.length < PAGE || (total && start >= total)) break;
    await sleep(1000);
  }
  return [...bundles.values()];
}