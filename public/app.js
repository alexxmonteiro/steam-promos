const $ = (id) => document.getElementById(id);
const CHAVE = 'steam-inventario';
let jogos = [];
let inventario = {};
try { inventario = JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch {}

function el(tag, props = {}, ...filhos) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...filhos);
  return node;
}

function marcar(jogo, estado) {
  if (estado) inventario[jogo.id] = { estado, jogo };
  else delete inventario[jogo.id];
  try { localStorage.setItem(CHAVE, JSON.stringify(inventario)); }
  catch { $('status').textContent = 'Não foi possível salvar o inventário neste navegador.'; }
  desenhar();
}

function cartao(jogo, emPromocao) {
  const img = el('img', { src: jogo.capa, alt: '', loading: 'lazy' });
  img.onerror = () => { img.onerror = null; if (jogo.miniatura) img.src = jogo.miniatura; };

  const escolha = el('select', { ariaLabel: `Inventário: ${jogo.titulo}` },
    new Option('Não salvo', ''), new Option('Quero comprar', 'quero'), new Option('Já tenho', 'tenho'));
  escolha.value = inventario[jogo.id]?.estado || '';
  escolha.onchange = () => marcar(jogo, escolha.value);

  const preco = emPromocao
    ? el('p', { className: 'preco' }, el('s', { textContent: jogo.textoOriginal }), el('strong', { textContent: jogo.textoFinal }))
    : el('p', { className: 'preco', textContent: 'Fora da lista de promoções atual' });
  const link = el('a', { href: jogo.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Abrir na Steam' });

  return el('article', {}, img,
    ...(emPromocao ? [el('span', { className: 'selo', textContent: `-${jogo.desconto}%` })] : []),
    el('div', { className: 'corpo' }, el('h2', { textContent: jogo.titulo }), preco,
      el('div', { className: 'acoes' }, escolha, link)));
}

function desenhar() {
  const termo = $('busca').value.trim().toLowerCase();
  const minimo = Number($('minimo').value) || 0;
  const lista = $('lista').value;
  const atuais = new Map(jogos.map((j) => [j.id, j]));
  const base = lista
    ? Object.values(inventario).filter((i) => i.estado === lista).map((i) => atuais.get(i.jogo.id) || i.jogo)
    : jogos;
  const ordens = {
    desconto: (a, b) => b.desconto - a.desconto,
    menor: (a, b) => a.precoFinal - b.precoFinal,
    maior: (a, b) => b.precoFinal - a.precoFinal,
    nome: (a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR'),
  };
  const visiveis = base
    .filter((j) => j.titulo.toLowerCase().includes(termo) && (lista || j.desconto >= minimo))
    .sort(ordens[$('ordem').value]);

  $('jogos').replaceChildren(...(visiveis.length
    ? visiveis.map((j) => cartao(j, atuais.has(j.id)))
    : [el('p', { textContent: lista ? 'Nada salvo aqui. Marque jogos nas promoções.' : 'Nenhum jogo com esses filtros.' })]));
}

async function carregar(forcar = false) {
  $('atualizar').disabled = true;
  $('status').textContent = 'Buscando promoções…';
  try {
    const resposta = await fetch(`/api/promocoes${forcar ? '?atualizar=1' : ''}`);
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    const dados = await resposta.json();
    jogos = dados.jogos;
    if (!forcar) $('minimo').value = dados.descontoMinimo;
    const hora = dados.atualizadoEm && new Date(dados.atualizadoEm).toLocaleString('pt-BR');
    $('status').textContent = {
      steam: `${jogos.length} jogos coletados em ${hora}.`,
      cache: `A Steam não respondeu. Mostrando dados de ${hora}.`,
      exemplo: `Dados de exemplo (preços fictícios). Falha na coleta: ${dados.erro}`,
    }[dados.fonte];
    desenhar();
  } catch (erro) {
    $('status').textContent = `Não foi possível falar com o servidor (${erro.message}). Tente novamente.`;
  } finally {
    $('atualizar').disabled = false;
  }
}

for (const id of ['busca', 'ordem', 'minimo', 'lista']) $(id).addEventListener('input', desenhar);
$('atualizar').onclick = () => carregar(true);
carregar();
