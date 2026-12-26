import { parsePrice } from './scraper.js';
import { psnCategories } from './categories.js';

const GQL_URL = 'https://web.np.playstation.com/api/graphql/v1/op';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fatal = (msg) => Object.assign(new Error(msg), { fatal: true });

function getConfig() {
  const { PSN_SHA256_HASH: hash, PSN_CATEGORY_ID: categoryId } = process.env;
  if (!hash || !categoryId) throw fatal('PSN desativada: defina PSN_SHA256_HASH e PSN_CATEGORY_ID no .env');
  let extraVariables = {};
  try { extraVariables = JSON.parse(process.env.PSN_VARIABLES_EXTRA || '{}'); }
  catch { throw fatal('PSN_VARIABLES_EXTRA não é um JSON válido'); }
  return {
    hash, extraVariables,
    categoryIds: categoryId.split(',').map((id) => id.trim()).filter(Boolean), // several IDs separated by comma
    operation: process.env.PSN_OPERATION || 'categoryGridRetrieve',
    pageSize: Math.min(Number(process.env.PSN_PAGE_SIZE) || 48, 100),
    pages: Number(process.env.PSN_MAX_PAGES) > 0 ? Math.min(Number(process.env.PSN_MAX_PAGES), 500) : 500 // empty/0 = until the last page,
  };
}

async function queryPage(config, categoryId, offset, attempts = 4) {
  const url = new URL(GQL_URL);
  url.search = new URLSearchParams({
    operationName: config.operation,
    variables: JSON.stringify({
      id: categoryId, pageArgs: { size: config.pageSize, offset }, filterBy: [], facetOptions: [], ...config.extraVariables,
    }),
    extensions: JSON.stringify({ persistedQuery: { version: 1, sha256Hash: config.hash } }),
  });
  const headers = {
    Accept: 'application/json', 'Content-Type': 'application/json',
    'Accept-Language': 'pt-BR,pt;q=0.9', 'x-psn-store-locale-override': 'pt-BR',
    Origin: 'https://store.playstation.com', Referer: 'https://store.playstation.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  };

  for (let i = 0; ; i++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
      if ([403, 429].includes(response.status) || response.status >= 500) {
        const error = new Error(`PSN respondeu HTTP ${response.status}${response.status === 403 ? ' (possível bloqueio do IP do servidor)' : ''}`);
        error.waitMs = Number(response.headers.get('retry-after')) * 1000 || 0;
        throw error;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.errors?.length) {
        const message = data?.errors?.[0]?.message || `HTTP ${response.status}`;
        throw fatal(`Erro da PSN: ${message}. O sha256Hash ou o ID da categoria podem ter expirado: recapture no DevTools.`);
      }
      const grid = data?.data?.categoryGridRetrieve;
      if (!Array.isArray(grid?.products)) throw fatal('Formato inesperado da PSN: data.categoryGridRetrieve.products ausente');
      return grid;
    } catch (error) {
      if (error.fatal || i + 1 >= attempts) throw error;
      await sleep(error.waitMs || 2000 * 2 ** i + Math.random() * 1000); // 2 s, 4 s, 8 s (+ jitter)
    }
  }
}

function normalize(p) {
  if (!p?.id || !p?.name || !p?.price) return null; // validate the essentials of the schema
  const originalPrice = parsePrice(String(p.price.basePrice ?? ''));
  const finalPrice = parsePrice(String(p.price.discountedPrice ?? ''));
  if (!originalPrice || finalPrice === null || finalPrice >= originalPrice) return null; // only items on sale
  const image = (p.media || []).find((m) => m.role === 'MASTER')?.url || p.media?.[0]?.url || '';
  return {
    id: `psn-${p.id}`, title: p.name, categories: psnCategories(p.name),
    discount: Math.round((1 - finalPrice / originalPrice) * 100),
    originalPrice, finalPrice,
    originalText: p.price.basePrice, finalText: p.price.discountedPrice,
    cover: image ? `${image}?w=460` : '',
    platforms: (p.platforms || []).filter((x) => /^PS[45]$/.test(x)),
    url: `https://store.playstation.com/pt-br/product/${p.id}`,
  };
}

export async function collectPsnDeals(onPartial = () => {}) {
  const config = getConfig();
  const games = new Map();
  for (const categoryId of config.categoryIds) {
    for (let page = 0; page < config.pages; page++) {
      try {
        if (page || games.size) await sleep(1500 + Math.random() * 1500);
        const grid = await queryPage(config, categoryId, page * config.pageSize);
        for (const p of grid.products) { const game = normalize(p); if (game) games.set(game.id, game); }
        onPartial([...games.values()]);
        if (grid.pageInfo?.isLast || !grid.products.length) break;
      } catch (error) {
        if (!games.size) throw error;
        break; // keep what was already collected and move on to the next category
      }
    }
  }
  if (!games.size) throw new Error('Nenhuma promoção da PSN extraída (categoria sem descontos ou campos mudaram)');
  return [...games.values()];
}