// ===== Config and state =====
const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'steam-inventory';
const CHUNK = 24; // cards rendered per step: the page stays light and the rest appears while scrolling
const EAGER = 6;  // the first cards load their image with high priority (faster first paint)
const collator = new Intl.Collator('pt-BR');

let games = [];            // everything the server sent (the full dataset, filtered in memory)
let onSale = new Set();    // ids of the games currently on sale
let view = [];             // games matching the filters, already sorted
let rendered = 0;          // how many of `view` are on screen
let activeStore = '';      // '' = all stores, 'steam' or 'psn'
let inventory = {};
const cardGames = new WeakMap(); // card element -> game (lets one listener serve every card)

// ===== Inventory (localStorage), with migration of the old Portuguese-named format =====
const LEGACY_FIELDS = { titulo: 'title', desconto: 'discount', precoOriginal: 'originalPrice', precoFinal: 'finalPrice',
  textoOriginal: 'originalText', textoFinal: 'finalText', capa: 'cover', miniatura: 'thumbnail', situacao: 'status' };
const LEGACY_STATES = { quero: 'want', tenho: 'owned' };
const migrate = (saved) => Object.fromEntries(Object.entries(saved).map(([id, e]) => [id, {
  state: LEGACY_STATES[e.estado] ?? e.state,
  game: Object.fromEntries(Object.entries(e.jogo ?? e.game).map(([k, v]) => [LEGACY_FIELDS[k] ?? k, v])),
}]));
try { inventory = migrate(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('steam-inventario')) || {}); } catch {}

function markGame(game, state) {
  if (state) inventory[game.id] = { state, game };
  else delete inventory[game.id];
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(inventory)); }
  catch { setStatus('Não foi possível salvar o inventário neste navegador.'); }
  if ($('list').value) renderGames(); // only the inventory view has to drop a game; elsewhere the select already shows it
}

// ===== Sorting: every order has tie-breakers, so the list never "jumps" between equal items =====
const byTitle = (a, b) => collator.compare(a.title, b.title);
const sorters = {
  discount: (a, b) => b.discount - a.discount || a.finalPrice - b.finalPrice || byTitle(a, b),
  lowest: (a, b) => a.finalPrice - b.finalPrice || b.discount - a.discount || byTitle(a, b),
  highest: (a, b) => b.finalPrice - a.finalPrice || b.discount - a.discount || byTitle(a, b),
  name: byTitle,
};

// ===== Cards =====
const cardTemplate = $('card-template').content.firstElementChild;

function addTags(container, game, isOnSale) {
  const add = (text, className) => { const span = document.createElement('span'); span.className = className; span.textContent = text; container.append(span); };
  if (isOnSale) add(`-${game.discount}%`, 'badge');
  add(game.store === 'psn' ? 'PSN' : 'Steam', 'tag');
  for (const platform of game.platforms || []) add(platform, 'tag');
  if (game.status) add(game.status === 'new' ? 'Nova' : 'Queda de preço', 'tag solid');
}

function createCard(game, isOnSale, eager) {
  const card = cardTemplate.cloneNode(true);
  cardGames.set(card, game);

  const img = card.querySelector('img');
  if (eager) { img.setAttribute('loading', 'eager'); img.setAttribute('fetchpriority', 'high'); }
  img.src = game.cover || game.thumbnail || '';

  card.querySelector('h2').textContent = game.title;
  card.querySelector('h2').title = game.title;
  addTags(card.querySelector('.tags'), game, isOnSale);

  const price = card.querySelector('.price');
  if (isOnSale) {
    price.querySelector('s').textContent = game.originalText;
    price.querySelector('strong').textContent = game.finalText;
  } else price.textContent = 'Fora da lista de promoções atual';

  const select = card.querySelector('select');
  select.value = inventory[game.id]?.state || '';
  select.setAttribute('aria-label', `Inventário: ${game.title}`);
  card.querySelector('a').href = game.url; // direct link to the store page of this game
  return card;
}

// ===== Rendering: filter everything in memory, draw only a window of it =====
const sentinel = $('sentinel');
const observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) renderChunk(); }, { rootMargin: '800px' });

function renderChunk() {
  const fragment = document.createDocumentFragment();
  const end = Math.min(rendered + CHUNK, view.length);
  for (; rendered < end; rendered++) fragment.append(createCard(view[rendered], onSale.has(view[rendered].id), rendered < EAGER));
  $('games').append(fragment);
  observer.unobserve(sentinel);
  if (rendered < view.length) observer.observe(sentinel); // observing again re-checks: fills tall screens at once
}

function renderGames() {
  const term = $('search').value.trim().toLowerCase();
  const minDiscount = Number($('minDiscount').value) || 0;
  const list = $('list').value;
  const base = list
    ? Object.values(inventory).filter((i) => i.state === list).map((i) => games.find((g) => g.id === i.game.id) || i.game)
    : games;
  view = base
    .filter((g) => (g.key ?? g.title.toLowerCase()).includes(term) && (!activeStore || (g.store || 'steam') === activeStore) && (list || g.discount >= minDiscount))
    .sort(sorters[$('sort').value]);

  rendered = 0;
  observer.unobserve(sentinel);
  const grid = $('games');
  grid.replaceChildren();
  if (view.length) renderChunk();
  else {
    const message = document.createElement('p');
    message.textContent = list ? 'Nada salvo aqui. Marque jogos nas promoções.' : 'Nenhum jogo com esses filtros.';
    grid.append(message);
  }
  $('count').textContent = `· ${view.length} ${view.length === 1 ? 'jogo' : 'jogos'}`;
}

// ===== Data =====
const setStatus = (text) => { $('statusText').textContent = text; };

async function loadDeals(force = false) {
  $('refresh').disabled = true;
  setStatus('Buscando promoções…');
  try {
    const response = await fetch(force ? '/api/deals?refresh=1' : '/api/deals');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    games = data.games;
    for (const game of games) game.key = game.title.toLowerCase(); // computed once, not on every keystroke
    onSale = new Set(games.map((g) => g.id));
    if (!force) $('minDiscount').value = data.minDiscount;
    setStatus(Object.entries(data.stores).map(([name, s]) => {
      const label = name === 'psn' ? 'PSN' : 'Steam';
      const time = s.updatedAt && new Date(s.updatedAt).toLocaleString('pt-BR');
      if (s.source === 'ok') return `${label}: atualizado em ${time}.`;
      if (s.source === 'cache') return `${label}: falhou (${s.error}); dados de ${time}.`;
      return `${label}: sem dados (${s.error})${name === 'steam' ? '. Mostrando exemplos fictícios' : ''}.`;
    }).join(' '));
    renderGames();
  } catch (error) {
    setStatus(`Não foi possível falar com o servidor (${error.message}). Tente novamente.`);
  } finally {
    $('refresh').disabled = false;
  }
}

// ===== Events (one listener per kind, shared by all cards) =====
const grid = $('games');
grid.addEventListener('change', (event) => {
  const select = event.target.closest('select');
  const game = select && cardGames.get(select.closest('article'));
  if (game) markGame(game, select.value);
});
grid.addEventListener('error', (event) => { // image failed: fall back to the thumbnail, once
  const img = event.target;
  const game = img.tagName === 'IMG' && cardGames.get(img.closest('article'));
  if (game?.thumbnail && img.src !== game.thumbnail) img.src = game.thumbnail;
}, true);

let searchTimer;
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderGames, 120); });
for (const id of ['sort', 'minDiscount', 'list']) $(id).addEventListener('input', renderGames);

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