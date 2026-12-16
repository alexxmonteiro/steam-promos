// FICTIONAL demo data: prices are not real.
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const samples = [
  ['620', 'Portal 2', 32.99, 90],
  ['1145360', 'Hades', 73.99, 50],
  ['413150', 'Stardew Valley', 24.99, 40],
  ['367520', 'Hollow Knight', 46.99, 50],
  ['292030', 'The Witcher 3: Wild Hunt', 129.99, 75],
].map(([id, title, originalPrice, discount]) => {
  const finalPrice = Math.round(originalPrice * (100 - discount)) / 100;
  return {
    id, title, discount, originalPrice, finalPrice,
    originalText: brl(originalPrice), finalText: brl(finalPrice),
    cover: `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg`,
    url: `https://store.steampowered.com/app/${id}/`,
  };
});