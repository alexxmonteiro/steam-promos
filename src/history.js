import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Compares the current collection with the previous one for the same store
// and flags games as "new" or "drop" (price decreased).
export async function compareWithHistory(store, games) {
  const dir = process.env.DATA_DIR || 'data';
  const file = `${dir}/history-${store}.json`;
  let previous = null;
  try { previous = JSON.parse(await readFile(file, 'utf8')); } catch {}

  const now = new Date().toISOString();
  const current = {};
  const changes = [];
  for (const game of games) {
    const before = previous?.[game.id];
    current[game.id] = { finalPrice: game.finalPrice, since: before?.since ?? now };
    if (!previous) continue; // first collection: nothing to compare
    if (!before) game.status = 'new';
    else if (game.finalPrice < before.finalPrice) game.status = 'drop';
    if (game.status) changes.push(game);
  }
  try { await mkdir(dir, { recursive: true }); await writeFile(file, JSON.stringify(current)); }
  catch (error) { console.error('Histórico não salvo:', error.message); }
  return changes;
}

export async function notify(store, changes) {
  if (!changes.length) return;
  const text = changes.slice(0, 15).map((g) =>
    `${g.status === 'new' ? '🆕' : '📉'} [${store.toUpperCase()}] ${g.title}: ${g.finalText} (-${g.discount}%) <${g.url}>`).join('\n');
  console.log(`Alertas ${store}:\n${text}`);
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: text.slice(0, 1900) }),
  }).catch((error) => console.error('Webhook falhou:', error.message));
}