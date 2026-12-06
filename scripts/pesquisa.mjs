// Envia para o Meilisearch os documentos gerados na construção (dist/pesquisa-documentos.json)
// e apaga o ficheiro de dist/, para não ficar público.
// Atualiza o índice «entradas» no próprio sítio e só envia o que mudou: cada documento leva uma
// impressão digital («h»); os que já estão iguais no Meilisearch não são reenviados, e os que
// deixaram de existir são apagados. Assim gasta pouca memória (o servidor tem 8 GB para tudo).
// Também garante que o índice dos livros existe, com as definições certas.
// Uso (no servidor, depois de «astro build»): node scripts/pesquisa.mjs
// Variáveis: MEILI_URL (ex.: http://127.0.0.1:7700) e MEILI_CHAVE_INDEXACAO (nunca a chave de pesquisa).
// Sem elas, só apaga o ficheiro. Um erro no Meilisearch não impede a publicação do site.
import { readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const FICHEIRO = 'dist/pesquisa-documentos.json';
const URL_M = process.env.MEILI_URL?.replace(/\/$/, '');
const CHAVE = process.env.MEILI_CHAVE_INDEXACAO;
const LOTE = 200;

// Abreviaturas que aparecem nos textos antigos e nas pesquisas (nos dois sentidos)
const PARES = [['d', 'dom'], ['d', 'dona'], ['pe', 'padre'], ['fr', 'frei'], ['sto', 'santo'], ['sta', 'santa'],
  ['s', 'são'], ['s', 'sao'], ['séc', 'século'], ['sec', 'seculo'], ['dr', 'doutor'], ['cón', 'cónego']];
const SINONIMOS = {};
for (const [a, b] of PARES) {
  (SINONIMOS[a] ??= []).push(b);
  (SINONIMOS[b] ??= []).push(a);
}

// Definições do índice das entradas
export const DEF_ENTRADAS = {
  searchableAttributes: ['t', 'a', 'r', 'texto'],
  displayedAttributes: ['id', 'h', 'l', 's', 'u', 't', 'k', 'a', 'r', 'texto', 'temas'],
  filterableAttributes: ['l', 'k', 'temas', 'subtemas', 'sec'],
  sortableAttributes: ['t'],
  localizedAttributes: [
    { attributePatterns: ['*'], locales: ['por', 'eng', 'spa'] },
  ],
  typoTolerance: { minWordSizeForTypos: { oneTypo: 5, twoTypos: 9 } },
  pagination: { maxTotalHits: 1000 },
  synonyms: SINONIMOS,
};

// Definições do índice dos livros (uma linha por página de livro; ainda vazio)
export const DEF_LIVROS = {
  searchableAttributes: ['titulo', 'autores', 'texto'],
  displayedAttributes: ['id', 'livro', 'pagina', 'titulo', 'autores', 'ano', 'lingua', 'direitos', 'texto', 'u'],
  filterableAttributes: ['livro', 'ano', 'lingua', 'direitos', 'temas'],
  sortableAttributes: ['ano', 'pagina'],
  localizedAttributes: [{ attributePatterns: ['*'], locales: ['por', 'eng', 'spa'] }],
  typoTolerance: { minWordSizeForTypos: { oneTypo: 5, twoTypos: 9 } },
  pagination: { maxTotalHits: 1000 },
  synonyms: SINONIMOS,
};

async function meili(metodo, caminho, corpo) {
  // Content-Type só quando há corpo: um DELETE com Content-Type e sem corpo fica à espera no Meilisearch.
  const cabecalhos = { Authorization: `Bearer ${CHAVE}` };
  if (corpo !== undefined) cabecalhos['Content-Type'] = 'application/json';
  const r = await fetch(`${URL_M}${caminho}`, {
    method: metodo,
    headers: cabecalhos,
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(120_000),
  });
  const texto = await r.text();
  const dados = texto ? JSON.parse(texto) : null;
  if (!r.ok && r.status !== 404) throw new Error(`Meilisearch ${r.status} em ${caminho}: ${texto.slice(0, 300)}`);
  return { estado: r.status, dados };
}

async function esperar(tarefa) {
  if (!tarefa?.taskUid && tarefa?.taskUid !== 0) return;
  for (let i = 0; i < 600; i++) {
    const { dados } = await meili('GET', `/tasks/${tarefa.taskUid}`);
    if (dados.status === 'succeeded') return;
    if (dados.status === 'failed' || dados.status === 'canceled') {
      throw new Error(`tarefa ${tarefa.taskUid} ${dados.status}: ${JSON.stringify(dados.error)}`);
    }
    await new Promise((ok) => setTimeout(ok, 500));
  }
  throw new Error(`tarefa ${tarefa.taskUid} sem resposta`);
}

async function apagarSeExistir(uid) {
  const { estado } = await meili('GET', `/indexes/${uid}`);
  if (estado !== 404) await esperar((await meili('DELETE', `/indexes/${uid}`)).dados);
}

async function garantirIndice(uid, definicoes) {
  const { estado } = await meili('GET', `/indexes/${uid}`);
  if (estado === 404) await esperar((await meili('POST', '/indexes', { uid, primaryKey: 'id' })).dados);
  await esperar((await meili('PATCH', `/indexes/${uid}/settings`, definicoes)).dados);
}

async function existentes(uid) {
  const mapa = new Map();
  for (let offset = 0; ; offset += 1000) {
    const { dados } = await meili('GET', `/indexes/${uid}/documents?fields=id,h&limit=1000&offset=${offset}`);
    for (const d of dados.results ?? []) mapa.set(String(d.id), d.h ?? '');
    if (!dados.results?.length || offset + 1000 >= dados.total) break;
  }
  return mapa;
}

async function principal() {
  if (!existsSync(FICHEIRO)) {
    console.log('pesquisa: não há documentos para enviar');
    return;
  }
  if (!URL_M || !CHAVE) {
    console.log('pesquisa: Meilisearch não configurado; documentos não enviados');
    return;
  }
  const documentos = JSON.parse(await readFile(FICHEIRO, 'utf-8'));
  for (const d of documentos) d.h = createHash('sha1').update(JSON.stringify(d)).digest('hex').slice(0, 16);
  await garantirIndice('entradas', DEF_ENTRADAS);
  await garantirIndice('livros_paginas', DEF_LIVROS);
  await apagarSeExistir('entradas_novo'); // restos do método antigo
  const atuais = await existentes('entradas');
  const novos = new Set(documentos.map((d) => d.id));
  const enviar = documentos.filter((d) => atuais.get(d.id) !== d.h);
  const apagar = [...atuais.keys()].filter((id) => !novos.has(id));
  for (let i = 0; i < enviar.length; i += LOTE) {
    await esperar((await meili('POST', '/indexes/entradas/documents', enviar.slice(i, i + LOTE))).dados);
  }
  for (let i = 0; i < apagar.length; i += 1000) {
    await esperar((await meili('POST', '/indexes/entradas/documents/delete-batch', apagar.slice(i, i + 1000))).dados);
  }
  const { dados: stats } = await meili('GET', '/indexes/entradas/stats');
  if (stats.numberOfDocuments !== documentos.length) {
    throw new Error(`o índice ficou com ${stats.numberOfDocuments} documentos em vez de ${documentos.length}`);
  }
  console.log(`pesquisa: ${documentos.length} documentos no Meilisearch (${enviar.length} enviados, ${apagar.length} apagados)`);
}

try {
  await principal();
} catch (erro) {
  console.error('pesquisa: ERRO ao atualizar o Meilisearch (o site é publicado na mesma):', erro.message);
} finally {
  await rm(FICHEIRO, { force: true });
}
