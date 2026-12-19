// ===== Config and state =====
const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'steam-inventory';
const EAGER = 6;  // the first cards load their image with high priority (faster first paint)
const collator = new Intl.Collator('pt-BR');

let games = [];            // everything the server sent (the full dataset, filtered in memory)
let onSale = new Set();    // ids of the games currently on sale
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

// ===== Categories: one carousel per category, in this order =====
const GROUPS = [
  { store: 'steam', categories: ['Todos da Steam', 'Ação e Aventura', 'RPG e Mundo Aberto', 'Indie e Estratégia'] },
  { store: 'psn', categories: ['Todos da PSN', 'Exclusivos e Narrativa', 'Ação e Combate', 'Multiplayer e Cooperativo'] },
];

// `games` is already filtered and sorted, so every category keeps that order. The first name of each
// group is the generic one (everything from the store); the others use `game.categories`, which the
// server fills from the store tags (Steam) or title rules (PSN). Empty categories are hidden.
function buildSections(games) {
  const sections = [];
  for (const { store, categories: [all, ...specific] } of GROUPS) {
    if (activeStore && activeStore !== store) continue;
    const ofStore = games.filter((g) => (g.store || 'steam') === store);
    sections.push({ name: all, games: ofStore });
    for (const name of specific) sections.push({ name, games: ofStore.filter((g) => g.categories?.includes(name)) });
  }
  return sections.filter((s) => s.games.length);
}

// ===== Carousel =====
const PREVIEW = 10; // games shown before "Ver mais"
const BATCH = 40;   // cards added per animation frame when a category is expanded (keeps the page smooth)
const sectionTemplate = $('section-template').content.firstElementChild;
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
let renderId = 0; // changes on every render: an expansion that is still running for an old render stops

function createSection({ name, games: list }, eagerImages) {
  const section = sectionTemplate.cloneNode(true);
  section.querySelector('.name').textContent = name;
  section.querySelector('.total').textContent = `(${list.length})`;
  const track = section.querySelector('.track');
  const [prev, next] = section.querySelectorAll('.arrow');
  prev.setAttribute('aria-label', `Anterior: ${name}`);
  next.setAttribute('aria-label', `Próximo: ${name}`);

  // arrows (desktop): smooth scroll, dimmed and disabled at the ends. On touch screens they are hidden by CSS.
  const sync = () => {
    prev.disabled = track.scrollLeft <= 2;
    next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
  };
  prev.onclick = () => track.scrollBy({ left: -track.clientWidth * 0.9, behavior: 'smooth' });
  next.onclick = () => track.scrollBy({ left: track.clientWidth * 0.9, behavior: 'smooth' });
  track.addEventListener('scroll', sync, { passive: true });
  if ('ResizeObserver' in window) new ResizeObserver(sync).observe(track);

  let more = null;
  const append = (items, offset) => {
    const fragment = document.createDocumentFragment();
    items.forEach((game, i) => fragment.append(createCard(game, onSale.has(game.id), eagerImages && offset + i < 5)));
    track.insertBefore(fragment, more); // before the "Ver mais" card (or at the end once it is gone)
  };

  append(list.slice(0, PREVIEW), 0);
  if (list.length > PREVIEW) {
    more = document.createElement('button');
    more.type = 'button';
    more.className = 'more';
    more.textContent = `Ver mais (${list.length - PREVIEW})`;
    more.onclick = async () => { // the rest of the category joins the same carousel
      const myRender = renderId;
      more.disabled = true;
      for (let i = PREVIEW; i < list.length && myRender === renderId; i += BATCH) {
        append(list.slice(i, i + BATCH), i);
        if (i === PREVIEW) track.scrollTo({ left: track.children[PREVIEW].offsetLeft, behavior: 'smooth' });
        await nextFrame();
      }
      more.remove();
      sync();
    };
    track.append(more);
  }
  requestAnimationFrame(sync);
  return section;
}

// ===== Rendering: filter everything in memory, then one carousel per category =====
function renderGames() {
  renderId++;
  const term = $('search').value.trim().toLowerCase();
  const minDiscount = Number($('minDiscount').value) || 0;
  const list = $('list').value;
  const base = list
    ? Object.values(inventory).filter((i) => i.state === list).map((i) => games.find((g) => g.id === i.game.id) || i.game)
    : games;
  const view = base
    .filter((g) => (g.key ?? g.title.toLowerCase()).includes(term) && (!activeStore || (g.store || 'steam') === activeStore) && (list || g.discount >= minDiscount))
    .sort(sorters[$('sort').value]);

  const sections = list ? (view.length ? [{ name: $('list').selectedOptions[0].textContent, games: view }] : []) : buildSections(view);
  const grid = $('games');
  if (sections.length) grid.replaceChildren(...sections.map((section, i) => createSection(section, i === 0)));
  else {
    const message = document.createElement('p');
    message.textContent = list ? 'Nada salvo aqui. Marque jogos nas promoções.' : 'Nenhum jogo com esses filtros.';
    grid.replaceChildren(message);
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