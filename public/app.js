const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'steam-inventory';
let games = [];
let activeStore = ''; // '' = all stores, 'steam' or 'psn'
let inventory = {};

// migrates inventories saved by the old Portuguese-named version
const LEGACY_FIELDS = { titulo: 'title', desconto: 'discount', precoOriginal: 'originalPrice', precoFinal: 'finalPrice',
  textoOriginal: 'originalText', textoFinal: 'finalText', capa: 'cover', miniatura: 'thumbnail', situacao: 'status' };
const LEGACY_STATES = { quero: 'want', tenho: 'owned' };
const migrate = (saved) => Object.fromEntries(Object.entries(saved).map(([id, e]) => [id, {
  state: LEGACY_STATES[e.estado] ?? e.state,
  game: Object.fromEntries(Object.entries(e.jogo ?? e.game).map(([k, v]) => [LEGACY_FIELDS[k] ?? k, v])),
}]));
try { inventory = migrate(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('steam-inventario')) || {}); } catch {}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function markGame(game, state) {
  if (state) inventory[game.id] = { state, game };
  else delete inventory[game.id];
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(inventory)); }
  catch { $('status').textContent = 'Não foi possível salvar o inventário neste navegador.'; }
  renderGames();
}

function tags(game, onSale) {
  const tag = (text, extra = '') => el('span', { className: `tag ${extra}`, textContent: text });
  return [
    ...(onSale ? [el('span', { className: 'badge', textContent: `-${game.discount}%` })] : []),
    tag(game.store === 'psn' ? 'PSN' : 'Steam'),
    ...(game.platforms || []).map((p) => tag(p)),
    ...(game.status ? [tag(game.status === 'new' ? 'Nova' : 'Queda de preço', 'solid')] : []),
  ];
}

function createCard(game, onSale) {
  const img = el('img', { src: game.cover, alt: '', loading: 'lazy' });
  img.onerror = () => { img.onerror = null; if (game.thumbnail) img.src = game.thumbnail; };

  const choice = el('select', { ariaLabel: `Inventário: ${game.title}` },
    new Option('Não salvo', ''), new Option('Quero comprar', 'want'), new Option('Já tenho', 'owned'));
  choice.value = inventory[game.id]?.state || '';
  choice.onchange = () => markGame(game, choice.value);

  const price = onSale
    ? el('p', { className: 'price' }, el('s', { textContent: game.originalText }), el('strong', { textContent: game.finalText }))
    : el('p', { className: 'price', textContent: 'Fora da lista de promoções atual' });
  const link = el('a', { href: game.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Abrir na loja' });

  return el('article', {}, img,
    el('div', { className: 'tags' }, ...tags(game, onSale)),
    el('div', { className: 'info' }, el('h2', { textContent: game.title }), price,
      el('div', { className: 'actions' }, choice, link)));
}

function renderGames() {
  const term = $('search').value.trim().toLowerCase();
  const minDiscount = Number($('minDiscount').value) || 0;
  const list = $('list').value;
  const current = new Map(games.map((g) => [g.id, g]));
  const base = list
    ? Object.values(inventory).filter((i) => i.state === list).map((i) => current.get(i.game.id) || i.game)
    : games;
  const sorters = {
    discount: (a, b) => b.discount - a.discount,
    lowest: (a, b) => a.finalPrice - b.finalPrice,
    highest: (a, b) => b.finalPrice - a.finalPrice,
    name: (a, b) => a.title.localeCompare(b.title, 'pt-BR'),
  };
  const visible = base
    .filter((g) => g.title.toLowerCase().includes(term) && (!activeStore || (g.store || 'steam') === activeStore) && (list || g.discount >= minDiscount))
    .sort(sorters[$('sort').value]);

  $('games').replaceChildren(...(visible.length
    ? visible.map((g) => createCard(g, current.has(g.id)))
    : [el('p', { textContent: list ? 'Nada salvo aqui. Marque jogos nas promoções.' : 'Nenhum jogo com esses filtros.' })]));
}

async function loadDeals(force = false) {
  $('refresh').disabled = true;
  $('status').textContent = 'Buscando promoções…';
  try {
    const response = await fetch(`/api/deals${force ? '?refresh=1' : ''}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    games = data.games;
    if (!force) $('minDiscount').value = data.minDiscount;
    $('status').textContent = Object.entries(data.stores).map(([name, s]) => {
      const label = name === 'psn' ? 'PSN' : 'Steam';
      const time = s.updatedAt && new Date(s.updatedAt).toLocaleString('pt-BR');
      if (s.source === 'ok') return `${label}: atualizado em ${time}.`;
      if (s.source === 'cache') return `${label}: falhou (${s.error}); dados de ${time}.`;
      return `${label}: sem dados (${s.error})${name === 'steam' ? '. Mostrando exemplos fictícios' : ''}.`;
    }).join(' ');
    renderGames();
  } catch (error) {
    $('status').textContent = `Não foi possível falar com o servidor (${error.message}). Tente novamente.`;
  } finally {
    $('refresh').disabled = false;
  }
}

for (const id of ['search', 'sort', 'minDiscount', 'list']) $(id).addEventListener('input', renderGames);
const tabs = document.querySelectorAll('.tab');
for (const tab of tabs) {
  tab.onclick = () => {
    activeStore = tab.dataset.store;
    for (const t of tabs) t.setAttribute('aria-pressed', String(t === tab));
    renderGames();
  };
}
$('refresh').onclick = () => loadDeals(true);
loadDeals();