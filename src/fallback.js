// Dados FICTÍCIOS de demonstração: os preços não são reais.
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const exemplos = [
  ['620', 'Portal 2', 32.99, 90],
  ['1145360', 'Hades', 73.99, 50],
  ['413150', 'Stardew Valley', 24.99, 40],
  ['367520', 'Hollow Knight', 46.99, 50],
  ['292030', 'The Witcher 3: Wild Hunt', 129.99, 75],
].map(([id, titulo, precoOriginal, desconto]) => {
  const precoFinal = Math.round(precoOriginal * (100 - desconto)) / 100;
  return {
    id, titulo, desconto, precoOriginal, precoFinal,
    textoOriginal: brl(precoOriginal), textoFinal: brl(precoFinal),
    capa: `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg`,
    url: `https://store.steampowered.com/app/${id}/`,
  };
});
