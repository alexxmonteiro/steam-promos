// Run with: npm run check:bundles -- 620     (620 = the Steam app id of a game)
// Shows what the store page of a game returns and which bundles were understood from it.
import 'dotenv/config';
import * as cheerio from 'cheerio';
import { parseBundles } from '../src/details.js';

const appId = process.argv[2] || '620';
const cc = process.env.STEAM_CC || 'br';
const lang = process.env.STEAM_LANG || 'brazilian';
const url = new URL(`https://store.steampowered.com/app/${appId}/`);
url.search = new URLSearchParams({ cc, l: lang });

try {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SteamPromos/1.0)', Cookie: 'birthtime=-2208988799; lastagecheckage=1-0-1900; mature_content=1; wants_mature_content=1' },
    signal: AbortSignal.timeout(15_000),
  });
  const html = await response.text();
  const $ = cheerio.load(html);
  console.log(`\nPágina do jogo ${appId}: HTTP ${response.status} | ${html.length} caracteres | título: ${$('title').text().trim().slice(0, 60)}`);
  console.log(`Elementos com data-ds-bundleid: ${$('[data-ds-bundleid]').length} | links /bundle/: ${$('a[href*="/bundle/"]').length}`);
  const bundles = parseBundles(html);
  console.log(`Bundles entendidos: ${bundles.length}`);
  for (const bundle of bundles) console.log(`  - ${bundle.name} | -${bundle.discount}% | ${bundle.originalText} -> ${bundle.finalText} | ${bundle.games} jogos | ${bundle.url}`);
  if (!bundles.length && $('[data-ds-bundleid]').length) {
    console.log('\nHá bundles na página, mas não foram entendidos. Cole isto (primeiro bloco):\n');
    console.log($.html($('[data-ds-bundleid]').first().closest('.game_area_purchase_game_wrapper, .game_area_purchase_game')).slice(0, 3000));
  } else if (!bundles.length) console.log('\nNenhum bundle na página deste jogo (ou a Steam mostrou uma página de verificação de idade/região).');
} catch (error) {
  console.log(`Falhou: ${error.message}`);
}
console.log('');