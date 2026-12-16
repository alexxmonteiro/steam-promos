import * as cheerio from 'cheerio';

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
    specials: '1', category1: '998', infinite: '1', start, count: '50',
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
      if (!data.results_html) throw new Error('Resposta da Steam sem results_html');
      return { html: data.results_html, total: Number(data.total_count) || Infinity };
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
    const id = row.attr('data-ds-appid');
    const title = row.find('.title').text().trim();
    const finalText = row.find('.discount_final_price').text().trim();
    const originalText = row.find('.discount_original_price').text().trim();
    const finalPrice = parsePrice(finalText);
    const originalPrice = parsePrice(originalText);
    // skip bundles (several ids), items without price and items not on sale
    if (!id || id.includes(',') || !title || finalPrice === null || !originalPrice) return [];
    const discount = Number(row.find('.discount_pct').text().replace(/\D/g, '')) ||
      Math.round((1 - finalPrice / originalPrice) * 100);
    return [{
      id, title, discount, originalPrice, finalPrice, originalText, finalText,
      cover: `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg`,
      thumbnail: row.find('img').attr('src') || '',
      url: `https://store.steampowered.com/app/${id}/`,
    }];
  });
}

export async function collectSteamDeals() {
  const pages = Math.min(Math.max(Number(process.env.MAX_PAGES) || 10, 1), 40);
  const games = new Map();
  let total = Infinity; // total_count reported by Steam, so we stop at the last page
  for (let p = 0; p < pages && p * 50 < total; p++) {
    try {
      if (p) await sleep(1000);
      const page = await fetchPage(p * 50);
      total = page.total;
      for (const game of extractGames(page.html)) games.set(game.id, game);
    } catch (error) {
      if (!games.size) throw error;
      break; // keep what was already collected
    }
  }
  if (!games.size) throw new Error('Nenhum jogo extraído: a estrutura da página pode ter mudado');
  return [...games.values()];
}