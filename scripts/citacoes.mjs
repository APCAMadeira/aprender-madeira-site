// Conta os artigos da Wikipédia que ligam ao Aprender Madeira e os trabalhos científicos que o citam
// (OpenAlex, pesquisa no texto completo por «aprenderamadeira») e grava dados/citacoes.json.
// Corre no servidor uma vez por semana, antes de reconstruir o site. A Wikipédia não precisa de chave;
// o OpenAlex usa a chave gratuita da APCA (OPENALEX_CHAVE), dentro do limite de 1 dólar por dia.
// No servidor grava fora do repositório (CITACOES_FICHEIRO), para não alterar ficheiros do Git.
// Uso: node scripts/citacoes.mjs
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const FICHEIRO = process.env.CITACOES_FICHEIRO || 'dados/citacoes.json';

const WIKIS = ['pt', 'en', 'es'];
const CONSULTAS = ['aprenderamadeira.net', '*.aprenderamadeira.net'];
const PROTOCOLOS = ['https', 'http'];
const AGENTE = 'AprenderMadeira/1.0 (https://aprenderamadeira.net; info@apca-madeira.org)';

async function ligacoes(wiki, consulta, protocolo) {
  const todas = [];
  let continuar = {};
  for (let i = 0; i < 50; i++) {
    const p = new URLSearchParams({
      action: 'query', list: 'exturlusage', euquery: consulta, euprotocol: protocolo,
      eunamespace: '0', eulimit: '500', format: 'json', ...continuar,
    });
    const r = await fetch(`https://${wiki}.wikipedia.org/w/api.php?${p}`, { headers: { 'User-Agent': AGENTE } });
    if (!r.ok) throw new Error(`Wikipédia ${wiki} respondeu ${r.status}`);
    const dados = await r.json();
    todas.push(...(dados.query?.exturlusage ?? []));
    if (!dados.continue) break;
    continuar = dados.continue;
  }
  return todas;
}

// /article/<slug> (formato atual) ou /<slug>/ (formato antigo do site)
function slugDe(url) {
  let caminho;
  try { caminho = decodeURIComponent(new URL(url).pathname); } catch { return null; }
  const m = caminho.match(/^\/article\/([^/]+)\/?$/) || caminho.match(/^\/([a-z0-9-]+)\/?$/);
  return m ? m[1].toLowerCase() : null;
}

const porEntrada = {};
const paginas = new Set();
for (const wiki of WIKIS) {
  for (const consulta of CONSULTAS) {
    for (const protocolo of PROTOCOLOS) {
      for (const l of await ligacoes(wiki, consulta, protocolo)) {
        paginas.add(`${wiki}:${l.title}`);
        const slug = slugDe(l.url);
        if (!slug) continue;
        const lista = (porEntrada[slug] ??= []);
        if (!lista.some((c) => c.lingua === wiki && c.titulo === l.title)) {
          lista.push({
            fonte: 'wikipedia', lingua: wiki, titulo: l.title,
            url: `https://${wiki}.wikipedia.org/wiki/${encodeURIComponent(l.title.replace(/ /g, '_'))}`,
          });
        }
      }
    }
  }
}

// Trabalhos científicos que mencionam o site no texto (OpenAlex). Ainda não se sabe que entrada citam:
// isso chega com os DOI (filtro «cites» do OpenAlex), a partir de 2027.
async function trabalhosCientificos() {
  const chave = process.env.OPENALEX_CHAVE;
  if (!chave) return null;
  const todos = [];
  let cursor = '*';
  for (let i = 0; i < 20 && cursor; i++) {
    const p = new URLSearchParams({
      filter: 'fulltext.search:aprenderamadeira', per_page: '100', cursor,
      select: 'id,doi,display_name,publication_year,authorships,primary_location',
    });
    const r = await fetch(`https://api.openalex.org/works?${p}`, { headers: { Authorization: `Bearer ${chave}`, 'User-Agent': AGENTE } });
    if (!r.ok) throw new Error(`OpenAlex respondeu ${r.status}`);
    const dados = await r.json();
    for (const w of dados.results ?? []) {
      todos.push({
        fonte: 'openalex', titulo: w.display_name, ano: w.publication_year,
        autores: (w.authorships ?? []).slice(0, 3).map((a) => a.author?.display_name).filter(Boolean),
        publicacao: w.primary_location?.source?.display_name ?? '',
        url: w.doi || w.primary_location?.landing_page_url || w.id,
      });
    }
    cursor = dados.meta?.next_cursor;
  }
  return todos.sort((a, b) => (b.ano ?? 0) - (a.ano ?? 0));
}

let cientificos = null;
try {
  cientificos = await trabalhosCientificos();
} catch (erro) {
  console.error('OpenAlex: não foi possível atualizar', erro.message);
}

await mkdir(dirname(FICHEIRO), { recursive: true });
await writeFile(FICHEIRO, JSON.stringify({
  geradoEm: new Date().toISOString(), paginasWikipedia: paginas.size, porEntrada,
  ...(cientificos ? { trabalhosCientificos: cientificos } : {}),
}, null, 1));
console.log(`${paginas.size} artigos da Wikipédia; ${Object.keys(porEntrada).length} entradas citadas;`,
  cientificos ? `${cientificos.length} trabalhos científicos (OpenAlex).` : 'OpenAlex sem chave ou sem resposta.');
