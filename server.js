import 'dotenv/config';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { coletarPromocoes } from './src/scraper.js';
import { exemplos } from './src/fallback.js';

const app = express();
const PORTA = Number(process.env.PORT) || 3000;
const VALIDADE = (Number(process.env.CACHE_MINUTES) || 15) * 60_000;
let cache = null;
let emAndamento = null;
let ultimaTentativa = 0;
let ultimoErro = null;

async function obterPromocoes(forcar) {
  const idade = Date.now() - ultimaTentativa;
  const expirou = idade > VALIDADE;
  // mínimo de 30 s entre buscas, para não sobrecarregar a Steam
  if (!emAndamento && (expirou || (forcar && idade > 30_000))) {
    ultimaTentativa = Date.now();
    emAndamento = coletarPromocoes()
      .then((jogos) => { cache = { jogos, atualizadoEm: new Date().toISOString() }; ultimoErro = null; })
      .catch((erro) => { ultimoErro = erro.message; console.error('Falha na coleta:', erro.message); })
      .finally(() => { emAndamento = null; });
  }
  await emAndamento;

  return {
    fonte: cache ? (ultimoErro ? 'cache' : 'steam') : 'exemplo',
    atualizadoEm: cache?.atualizadoEm ?? null,
    erro: ultimoErro,
    descontoMinimo: Number(process.env.DESCONTO_MINIMO) || 0,
    jogos: cache?.jogos ?? exemplos,
  };
}

app.use(express.static(fileURLToPath(new URL('./public', import.meta.url))));
app.get('/api/promocoes', async (req, res) => {
  res.json(await obterPromocoes(req.query.atualizar === '1'));
});

app.listen(PORTA, () => console.log(`Abra http://localhost:${PORTA}`));
