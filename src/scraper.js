import * as cheerio from 'cheerio';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// "R$ 59,99" ou "$1,299.00" -> número
function paraNumero(texto) {
  const limpo = texto.replace(/[^\d.,]/g, '');
  if (!limpo) return null;
  const decimais = /[.,]\d{2}$/.test(limpo);
  return Number(limpo.replace(/[.,]/g, '')) / (decimais ? 100 : 1);
}

async function baixarPagina(inicio, tentativas = 3) {
  const url = new URL('https://store.steampowered.com/search/results/');
  url.search = new URLSearchParams({
    specials: '1', category1: '998', infinite: '1', start: inicio, count: '50',
    cc: process.env.STEAM_CC || 'br', l: process.env.STEAM_LANG || 'brazilian',
  });

  for (let i = 1; ; i++) {
    try {
      const resposta = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SteamPromos/1.0)', Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!resposta.ok) throw new Error(`Steam respondeu HTTP ${resposta.status}`);
      const dados = await resposta.json();
      if (!dados.results_html) throw new Error('Resposta da Steam sem results_html');
      return dados.results_html;
    } catch (erro) {
      if (i >= tentativas) throw erro;
      await esperar(1500 * 2 ** (i - 1)); // 1,5 s, 3 s
    }
  }
}

export function extrairJogos(html) {
  const $ = cheerio.load(html);
  return $('a.search_result_row').toArray().flatMap((el) => {
    const linha = $(el);
    const id = linha.attr('data-ds-appid');
    const titulo = linha.find('.title').text().trim();
    const textoFinal = linha.find('.discount_final_price').text().trim();
    const textoOriginal = linha.find('.discount_original_price').text().trim();
    const precoFinal = paraNumero(textoFinal);
    const precoOriginal = paraNumero(textoOriginal);
    // ignora pacotes (vários ids), itens sem preço e sem promoção
    if (!id || id.includes(',') || !titulo || precoFinal === null || !precoOriginal) return [];
    const desconto = Number(linha.find('.discount_pct').text().replace(/\D/g, '')) ||
      Math.round((1 - precoFinal / precoOriginal) * 100);
    return [{
      id, titulo, desconto, precoOriginal, precoFinal, textoOriginal, textoFinal,
      capa: `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg`,
      miniatura: linha.find('img').attr('src') || '',
      url: `https://store.steampowered.com/app/${id}/`,
    }];
  });
}

export async function coletarPromocoes() {
  const paginas = Math.min(Math.max(Number(process.env.MAX_PAGES) || 2, 1), 5);
  const jogos = new Map();
  for (let p = 0; p < paginas; p++) {
    try {
      if (p) await esperar(1000);
      for (const jogo of extrairJogos(await baixarPagina(p * 50))) jogos.set(jogo.id, jogo);
    } catch (erro) {
      if (!jogos.size) throw erro;
      break; // mantém o que já foi coletado
    }
  }
  if (!jogos.size) throw new Error('Nenhum jogo extraído: a estrutura da página pode ter mudado');
  return [...jogos.values()];
}
