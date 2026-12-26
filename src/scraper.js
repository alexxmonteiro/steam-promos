import * as cheerio from 'cheerio';
import { steamCategories } from './categories.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// "R$ 59,99" or "$1,299.00" -> number
export function parsePrice(text) {
  const cleaned = text.replace(/[^\d.,]/g, '');
  if (!cleaned) return null;
  const hasDecimals = /[.,]\d{2}$/.test(cleaned);
  return Number(cleaned.replace(/[.,]/g, '')) / (hasDecimals ? 100 : 1);
}

async function fetchPage(start, attempts = 3) {
  const url = new URL('https://store.steampowered.com/search/results/');
  url.search = new URLSearchParams({
    specials: '1', category1: '998' /* 998 = games */, infinite: '1', start, count: '50',
    cc: process.env.STEAM_CC || 'br', l: process.env.STEAM_LANG || 'brazilian',
    ...(process.env.STEAM_SORT ? { sort_by: process.env.STEAM_SORT } : {}),
  });

  for (let i = 1; ; i++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SteamPromos/1.0)', Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Steam respondeu HTTP ${response.status}`);
      const data = await response.json();
      if (typeof data.results_html !== 'string') throw new Error('Resposta da Steam sem results_html'); // an empty string just means no results
      // total_count 0 really means "no results"; only a missing/invalid value means "unknown"
      const total = Number(data.total_count);
      return { html: data.results_html, total: data.total_count != null && Number.isFinite(total) ? total : Infinity };
    } catch (error) {
      if (i >= attempts) throw error;
      await sleep(1500 * 2 ** (i - 1)); // 1.5 s, 3 s
    }
  }
}

export function extractGames(html) {
  const $ = cheerio.load(html);
  return $('a.search_result_row').toArray().flatMap((el) => {
    const row = $(el);
    // a row is one game (a single app id); bundles and packages with several apps are not listed here
    const appIds = (row.attr('data-ds-appid') || '').split(',').filter(Boolean);
    const id = appIds.length === 1 ? appIds[0] : null;
    const title = row.find('.title').text().trim();
    const finalText = row.find('.discount_final_price').text().trim();
    const originalText = row.find('.discount_original_price').text().trim();
    const finalPrice = parsePrice(finalText);
    const originalPrice = parsePrice(originalText);
    // skip items without price and items not on sale
    if (!id || !title || finalPrice === null || !originalPrice) return [];
    const discount = Number(row.find('.discount_pct').text().replace(/\D/g, '')) ||
      Math.round((1 - finalPrice / originalPrice) * 100);
    let tagIds = [];
    try { tagIds = JSON.parse(row.attr('data-ds-tagids') || '[]'); } catch {}
    return [{
      id, title, categories: steamCategories(tagIds), discount, originalPrice, finalPrice, originalText, finalText,
      cover: `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg`,
      thumbnail: row.find('img').attr('src') || '',
      url: `https://store.steampowered.com/app/${id}/`,
    }];
  });
}

// onPartial(list) is called after every batch, so the server can show games while the collection is still running
export async function collectSteamDeals(onPartial = () => {}) {
  // MAX_PAGES empty/0 = until Steam has no more deals (safety limit: 1000 pages = 50,000 games)
  const maxPages = Number(process.env.MAX_PAGES) > 0 ? Math.min(Number(process.env.MAX_PAGES), 1000) : 1000;
  const games = new Map();
  // returns false when the page had no result rows at all
  const add = (page) => {
    for (const game of extractGames(page.html)) games.set(game.id, game);
    onPartial([...games.values()]);
    return page.html.includes('search_result_row');
  };

  const first = await fetchPage(0); // a failure here means there is nothing to show: let it throw
  if (!add(first)) throw new Error('Nenhum jogo extraído: a estrutura da página pode ter mudado');
  const lastPage = Math.min(maxPages, Math.ceil(first.total / 50)); // total is Infinity when Steam omits it

  // two pages in parallel (about half the time), with a pause between pairs to stay polite
  for (let p = 1; p < lastPage; p += 2) {
    await sleep(700);
    const results = await Promise.allSettled([p, p + 1].filter((n) => n < lastPage).map((n) => fetchPage(n * 50)));
    let withRows = false;
    for (const result of results) if (result.status === 'fulfilled' && add(result.value)) withRows = true;
    if (results.some((r) => r.status === 'rejected') || !withRows) break; // keep what was collected; stop at empty pages
  }
  if (!games.size) throw new Error('Nenhum jogo extraído: a estrutura da página pode ter mudado');
  return [...games.values()];
}