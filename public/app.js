// ===== Config and state =====
const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'steam-inventory';
const PAGE_SIZE = 80; // games per page
const EAGER = 6;      // the first rows load their image with high priority
const collator = new Intl.Collator('pt-BR');

let games = [];         // every game the server sent: search, filters and sorting always run over ALL of them
let onSale = new Set(); // ids of the games currently on sale
let view = [];          // games that match the filters, already sorted
let page = 1;           // current page of `view`
let activeStore = '';   // '' = all stores, 'steam' or 'psn'
let inventory = {};
const gameOfRow = new WeakMap(); // row element -> game (one listener serves every row)

// ===== Small helpers =====
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const setStatus = (text) => { $('statusText').textContent = text; };

// lowercase and without accents, so "acao" finds "Ação"
const fold = (text) => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// what the search looks at: title, genres, store and platforms (computed once per game)
const keyOf = (game) => (game.key ??= fold([game.title, (game.categories || []).join(' '),
  game.store === 'psn' ? 'psn playstation' : 'steam', (game.platforms || []).join(' ')].join(' ')));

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
  for (const row of $('games').children) { // keep the select of the visible row in sync (it may have been changed in the panel)
    if (gameOfRow.get(row)?.id === game.id) row.querySelector('select').value = state;
  }
  if ($('list').value) renderGames({ keepPage: true }); // only the inventory view has to drop a game
}

// ===== Sorting: every order has tie-breakers, so the list never "jumps" between equal items =====
const byTitle = (a, b) => collator.compare(a.title, b.title);
const sorters = {
  discount: (a, b) => b.discount - a.discount || a.finalPrice - b.finalPrice || byTitle(a, b),
  lowest: (a, b) => a.finalPrice - b.finalPrice || b.discount - a.discount || byTitle(a, b),
  highest: (a, b) => b.finalPrice - a.finalPrice || b.discount - a.discount || byTitle(a, b),
  name: byTitle,
};

// ===== Images: a chain of candidates, so a missing banner never shows up as a broken icon =====
// Older Steam games have no art at the usual address, so the next candidates are tried one by one.
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

function imageChain(game) {
  const steamId = game.store !== 'psn' && /^\d+$/.test(game.id) ? game.id : null;
  const art = (path) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamId}/${path}`;
  return [...new Set([game.cover, game.thumbnail, ...(steamId ? [
    `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${steamId}/header.jpg`,
    art('capsule_616x353.jpg'), art('capsule_231x87.jpg')] : [])].filter(Boolean))];
}
function failImage(img) { img.classList.add('failed'); img.src = BLANK; } // an empty frame instead of a broken icon
function showImage(img, game) {
  const [first] = imageChain(game);
  if (first) img.src = first; else failImage(img);
}
function nextImage(img, game) { // called when the current image failed to load
  if (img.classList.contains('failed')) return;
  const chain = imageChain(game);
  const next = chain[chain.indexOf(img.getAttribute('src')) + 1];
  if (next) img.src = next; else failImage(img);
}

// ===== Pieces shared by the list rows and the details panel =====
function addTags(container, game) {
  const add = (text, className = 'tag') => container.append(el('span', { className, textContent: text }));
  add(game.store === 'psn' ? 'PSN' : 'Steam');
  for (const platform of game.platforms || []) add(platform);
  if (game.status) add(game.status === 'new' ? 'Nova' : 'Queda de preço', 'tag solid');
}

function priceParts(game, isOnSale) {
  if (!isOnSale) return [document.createTextNode('Fora da lista de promoções atual')];
  return [el('span', { className: 'badge', textContent: `-${game.discount}%` }),
    el('s', { textContent: game.originalText }), el('strong', { textContent: game.finalText })];
}

function inventorySelect(game) {
  const select = el('select', {}, new Option('Não salvo', ''), new Option('Quero comprar', 'want'), new Option('Já tenho', 'owned'));
  select.value = inventory[game.id]?.state || '';
  select.setAttribute('aria-label', `Inventário: ${game.title}`);
  return select;
}

// ===== List rows =====
const rowTemplate = $('row-template').content.firstElementChild;

function createRow(game, isOnSale, eager) {
  const row = rowTemplate.cloneNode(true);
  gameOfRow.set(row, game);

  const img = row.querySelector('img');
  if (eager) { img.setAttribute('loading', 'eager'); img.setAttribute('fetchpriority', 'high'); }
  showImage(img, game);

  const open = row.querySelector('.game-open');
  open.textContent = game.title;
  open.title = game.title;
  open.setAttribute('aria-label', `Ver detalhes: ${game.title}`);

  const meta = row.querySelector('.game-meta');
  addTags(meta, game);
  if (game.categories?.length) meta.append(el('span', { className: 'genres', textContent: game.categories.join(' · ') }));

  row.querySelector('.game-price').append(...priceParts(game, isOnSale));
  row.querySelector('select').value = inventory[game.id]?.state || '';
  row.querySelector('select').setAttribute('aria-label', `Inventário: ${game.title}`);
  row.querySelector('a').href = game.url; // direct link to the store page of this game
  return row;
}

// ===== Filtering + pagination: filter everything in memory, draw one page of it =====
function renderGames({ keepPage = false } = {}) {
  const terms = fold($('search').value).split(/\s+/).filter(Boolean); // every word must match
  const minDiscount = Number($('minDiscount').value) || 0;
  const genre = $('genre').value;
  const list = $('list').value;
  const base = list
    ? Object.values(inventory).filter((i) => i.state === list).map((i) => games.find((g) => g.id === i.game.id) || i.game)
    : games;

  const inGenre = (g) => !genre || (genre === 'Outros' ? !g.categories?.length : g.categories?.includes(genre));
  view = base
    .filter((g) => (!activeStore || (g.store || 'steam') === activeStore) && inGenre(g)
      && (list || g.discount >= minDiscount) && terms.every((t) => keyOf(g).includes(t)))
    .sort(sorters[$('sort').value]);

  if (!keepPage) page = 1;
  renderPage();
}

function renderPage() {
  const pages = Math.max(1, Math.ceil(view.length / PAGE_SIZE));
  page = Math.min(Math.max(page, 1), pages);
  const slice = view.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const fragment = document.createDocumentFragment();
  slice.forEach((game, i) => fragment.append(createRow(game, onSale.has(game.id), i < EAGER)));
  if (!slice.length) {
    fragment.append(el('li', { className: 'empty', textContent: $('list').value ? 'Nada salvo aqui. Marque jogos nas promoções.' : 'Nenhum jogo com esses filtros.' }));
  }
  $('games').replaceChildren(fragment);

  for (const pager of document.querySelectorAll('.pager')) {
    pager.hidden = pages <= 1;
    pager.querySelector('[data-info]').textContent = `Página ${page} de ${pages}`;
    pager.querySelector('[data-prev]').disabled = page <= 1;
    pager.querySelector('[data-next]').disabled = page >= pages;
  }
  const total = view.length.toLocaleString('pt-BR');
  $('count').textContent = `· ${total} ${view.length === 1 ? 'jogo' : 'jogos'}`;
}

function goToPage(number) {
  page = number;
  renderPage();
  $('pagerTop').scrollIntoView({ block: 'start' }); // back to the top of the new page
}

// ===== Details panel (side drawer) =====
const drawer = $('drawer');
const backdrop = $('backdrop');
let drawerTrigger = null;  // the button that opened the panel (focus goes back to it)
let detailsRequest = null; // AbortController of the details request in flight

const note = (text) => el('p', { className: 'note', textContent: text });
const section = (title, ...content) => el('section', {}, el('h3', { textContent: title }), ...content);
function definitionList(rows) { // skips empty values
  const list = el('dl', { className: 'detail-list' });
  for (const [label, value] of rows) {
    const text = Array.isArray(value) ? value.join(', ') : value;
    if (text) list.append(el('dt', { textContent: label }), el('dd', { textContent: String(text) }));
  }
  return list;
}

// everything we already know from the list (works for both stores)
function drawerBasics(game) {
  const cover = el('img', { className: 'drawer-cover', alt: '', width: 460, height: 215 });
  cover.addEventListener('error', () => nextImage(cover, game));
  showImage(cover, game);
  const meta = el('div', { className: 'game-meta' });
  addTags(meta, game);
  const select = inventorySelect(game);
  select.onchange = () => markGame(game, select.value);
  return [
    cover,
    meta,
    el('p', { className: 'game-price' }, ...priceParts(game, onSale.has(game.id))),
    el('div', { className: 'drawer-actions' }, select,
      el('a', { href: game.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Abrir na loja' })),
    section('Informações', definitionList([
      ['Loja', game.store === 'psn' ? 'PlayStation Store' : 'Steam'],
      ['Plataformas', game.platforms],
      ['Gêneros', game.categories],
      ['Preço original', game.originalText],
      ['Preço promocional', onSale.has(game.id) ? game.finalText : ''],
      ['Desconto', onSale.has(game.id) ? `${game.discount}%` : ''],
    ])),
  ];
}

// specs that only the Steam API gives (loaded on demand)
function steamDetailNodes(d) {
  const nodes = [];
  if (d.description) nodes.push(section('Sobre o jogo', el('p', { className: 'prose', textContent: d.description })));
  nodes.push(section('Especificações', definitionList([
    ['Lançamento', d.releaseDate], ['Desenvolvedora', d.developers], ['Editora', d.publishers],
    ['Gêneros (Steam)', d.genres], ['Recursos', d.features], ['Sistemas', d.platforms],
    ['Idiomas', d.languages], ['Metacritic', d.metacritic],
  ])));
  if (d.requirements.minimum) nodes.push(section('Requisitos mínimos (PC)', el('pre', { className: 'requirements', textContent: d.requirements.minimum })));
  if (d.requirements.recommended) nodes.push(section('Requisitos recomendados (PC)', el('pre', { className: 'requirements', textContent: d.requirements.recommended })));
  return nodes;
}

// bundles that include this game (Steam only): name, discount, prices and a link to the bundle page
const BUNDLES_TITLE = 'Bundles com este jogo';
function bundleNodes(list) {
  if (!list.length) return [section(BUNDLES_TITLE, note('Nenhum bundle encontrado para este jogo.'))];
  const items = list.map((bundle) => {
    const price = el('p', { className: 'game-price' });
    if (bundle.discount) price.append(el('span', { className: 'badge', textContent: `-${bundle.discount}%` }));
    if (bundle.discount && bundle.originalText) price.append(el('s', { textContent: bundle.originalText }));
    if (bundle.finalText) price.append(el('strong', { textContent: bundle.finalText }));
    return el('li', {},
      el('a', { href: bundle.url, target: '_blank', rel: 'noopener noreferrer', textContent: bundle.name }),
      ...(bundle.games ? [el('span', { className: 'note', textContent: `${bundle.games} jogos no bundle` })] : []),
      price);
  });
  return [section(`${BUNDLES_TITLE} (${list.length})`, el('ul', { className: 'bundle-list' }, ...items))];
}

async function loadSteamBundles(game, box, signal) {
  try {
    const response = await fetch(`/api/details/steam/${game.id}/bundles`, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const list = await response.json();
    if (!signal.aborted) box.replaceChildren(...bundleNodes(list));
  } catch (error) {
    if (error.name !== 'AbortError') box.replaceChildren(section(BUNDLES_TITLE, note('Não foi possível verificar os bundles deste jogo agora.')));
  }
}

async function loadSteamDetails(game, box, signal) {
  try {
    const response = await fetch(`/api/details/steam/${game.id}`, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const details = await response.json();
    if (signal.aborted) return;
    box.replaceChildren(...steamDetailNodes(details));
    const cover = $('drawerBody').querySelector('.drawer-cover'); // every candidate failed: use the banner Steam just told us about
    if (cover?.classList.contains('failed') && details.headerImage) { cover.classList.remove('failed'); cover.src = details.headerImage; }
  } catch (error) {
    if (error.name !== 'AbortError') box.replaceChildren(note('Não foi possível carregar as especificações agora. As informações acima continuam valendo, e a página da loja tem todos os detalhes.'));
  }
}

function openDetails(game, trigger) {
  drawerTrigger = trigger;
  detailsRequest?.abort();
  detailsRequest = new AbortController();

  const isSteam = game.store !== 'psn' && /^\d+$/.test(game.id);
  const bundleBox = el('div', { className: 'bundles' }, section(BUNDLES_TITLE, note('Procurando bundles…')));
  const box = el('div', { className: 'details' }, note(isSteam ? 'Carregando especificações…'
    : 'A lista de ofertas da PlayStation Store não traz descrição nem especificações. Abra a página do jogo na loja para ver tudo.'));

  $('drawerTitle').textContent = game.title;
  $('drawerBody').replaceChildren(...drawerBasics(game), ...(isSteam ? [bundleBox] : []), box);
  $('drawerBody').scrollTop = 0;

  drawer.classList.add('is-open');
  backdrop.classList.add('is-open');
  drawer.setAttribute('aria-hidden', 'false');
  document.body.classList.add('drawer-open');
  $('app').inert = true; // keyboard and screen readers stay inside the panel
  $('drawerClose').focus();
  if (isSteam) {
    loadSteamBundles(game, bundleBox, detailsRequest.signal);
    loadSteamDetails(game, box, detailsRequest.signal);
  }
}

function closeDetails() {
  if (!drawer.classList.contains('is-open')) return;
  detailsRequest?.abort();
  drawer.classList.remove('is-open');
  backdrop.classList.remove('is-open');
  drawer.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('drawer-open');
  $('app').inert = false;
  drawerTrigger?.focus();
}

// ===== Data =====
function fillGenres(genres) {
  const select = $('genre');
  const current = select.value;
  select.replaceChildren(new Option('Todos os gêneros', ''), ...genres.map((g) => new Option(`${g.name} (${g.count})`, g.name)));
  select.value = genres.some((g) => g.name === current) ? current : '';
}

const POLL_MS = 5000;
let pollTimer;
let lastEtag = '';

// poll = true: silent re-check while a collection is running (no spinner, keeps the current page)
async function loadDeals({ force = false, poll = false } = {}) {
  clearTimeout(pollTimer);
  if (!poll) { $('refresh').disabled = true; setStatus('Buscando promoções…'); }
  try {
    const response = await fetch(force ? '/api/deals?refresh=1' : '/api/deals');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const etag = response.headers?.get?.('ETag') ?? '';
    const unchanged = poll && etag && etag === lastEtag; // nothing new since the last check
    lastEtag = etag;
    const data = await response.json();
    if (Object.values(data.stores).some((s) => s.busy)) pollTimer = setTimeout(() => loadDeals({ poll: true }), POLL_MS);
    if (unchanged) return;
    games = data.games;
    onSale = new Set(games.map((g) => g.id));
    fillGenres(data.genres || []);
    if (!force) $('minDiscount').value = data.minDiscount;
    setStatus(Object.entries(data.stores).map(([name, s]) => {
      const label = name === 'psn' ? 'PSN' : 'Steam';
      const time = s.updatedAt && new Date(s.updatedAt).toLocaleString('pt-BR');
      if (s.source === 'loading') return `${label}: coletando… ${s.count} jogos até agora.`;
      const busy = s.busy ? ' Atualizando…' : '';
      if (s.source === 'ok') return `${label}: atualizado em ${time}.${busy}`;
      if (s.source === 'cache') return `${label}: falhou (${s.error}); dados de ${time}.${busy}`;
      return `${label}: sem dados (${s.error})${name === 'steam' ? '. Mostrando exemplos fictícios' : ''}.${busy}`;
    }).join(' '));
    renderGames({ keepPage: poll });
  } catch (error) {
    setStatus(`Não foi possível falar com o servidor (${error.message}). Tente novamente.`);
  } finally {
    if (!poll) $('refresh').disabled = false;
  }
}

// ===== Events (one listener per kind, shared by all rows) =====
const list = $('games');
list.addEventListener('click', (event) => { // the title button covers the whole row, except the select and the link
  const open = event.target.closest('.game-open');
  const game = open && gameOfRow.get(open.closest('li'));
  if (game) openDetails(game, open);
});
list.addEventListener('change', (event) => {
  const select = event.target.closest('select');
  const game = select && gameOfRow.get(select.closest('li'));
  if (game) markGame(game, select.value);
});
list.addEventListener('error', (event) => { // image failed: try the next candidate
  const img = event.target;
  const game = img.tagName === 'IMG' && gameOfRow.get(img.closest('li'));
  if (game) nextImage(img, game);
}, true);

$('drawerClose').addEventListener('click', closeDetails);
backdrop.addEventListener('click', closeDetails);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeDetails(); });

for (const pager of document.querySelectorAll('.pager')) {
  pager.querySelector('[data-prev]').addEventListener('click', () => goToPage(page - 1));
  pager.querySelector('[data-next]').addEventListener('click', () => goToPage(page + 1));
}

let searchTimer;
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderGames, 120); });
for (const id of ['sort', 'genre', 'minDiscount', 'list']) $(id).addEventListener('input', () => renderGames());

const tabs = document.querySelectorAll('.tab');
for (const tab of tabs) {
  tab.onclick = () => {
    activeStore = tab.dataset.store;
    for (const t of tabs) t.setAttribute('aria-pressed', String(t === tab));
    renderGames();
  };
}
$('refresh').onclick = () => loadDeals({ force: true });
loadDeals();