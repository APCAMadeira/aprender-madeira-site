// Envia para o Meilisearch os documentos gerados na construção (dist/pesquisa-documentos.json)
// e apaga o ficheiro de dist/, para não ficar público.
// Reconstrói o índice ao lado («entradas_novo») e troca-o pelo atual no fim, por isso a pesquisa
// nunca fica vazia nem a meio. Também garante que o índice dos livros existe, com as definições certas.
// Uso (no servidor, depois de «astro build»): node scripts/pesquisa.mjs
// Variáveis: MEILI_URL (ex.: http://127.0.0.1:7700) e MEILI_CHAVE_INDEXACAO (nunca a chave de pesquisa).
// Sem elas, só apaga o ficheiro. Um erro no Meilisearch não impede a publicação do site.
import { readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const FICHEIRO = 'dist/pesquisa-documentos.json';
const URL_M = process.env.MEILI_URL?.replace(/\/$/, '');
const CHAVE = process.env.MEILI_CHAVE_INDEXACAO;
const LOTE = 400;

// Definições do índice das entradas
export const DEF_ENTRADAS = {
  searchableAttributes: ['t', 'a', 'r', 'texto'],
  displayedAttributes: ['id', 'l', 's', 'u', 't', 'k', 'a', 'r', 'texto', 'temas'],
  filterableAttributes: ['l', 'k', 'temas', 'subtemas'],
  sortableAttributes: ['t'],
  localizedAttributes: [
    { attributePatterns: ['*'], locales: ['por', 'eng', 'spa'] },
  ],
  typoTolerance: { minWordSizeForTypos: { oneTypo: 5, twoTypos: 9 } },
  pagination: { maxTotalHits: 1000 },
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
  await garantirIndice('entradas', DEF_ENTRADAS);
  await garantirIndice('livros_paginas', DEF_LIVROS);
  // índice novo ao lado, depois troca
  await apagarSeExistir('entradas_novo');
  await garantirIndice('entradas_novo', DEF_ENTRADAS);
  for (let i = 0; i < documentos.length; i += LOTE) {
    await esperar((await meili('POST', '/indexes/entradas_novo/documents', documentos.slice(i, i + LOTE))).dados);
  }
  const { dados: novo } = await meili('GET', '/indexes/entradas_novo/stats');
  if (novo.numberOfDocuments !== documentos.length) {
    throw new Error(`índice novo com ${novo.numberOfDocuments} documentos em vez de ${documentos.length}`);
  }
  await esperar((await meili('POST', '/swap-indexes', [{ indexes: ['entradas', 'entradas_novo'] }])).dados);
  await apagarSeExistir('entradas_novo');
  const porLingua = documentos.reduce((n, d) => ({ ...n, [d.l]: (n[d.l] ?? 0) + 1 }), {});
  console.log(`pesquisa: ${documentos.length} documentos no Meilisearch`, porLingua);
}

try {
  await principal();
} catch (erro) {
  console.error('pesquisa: ERRO ao atualizar o Meilisearch (o site é publicado na mesma):', erro.message);
} finally {
  await rm(FICHEIRO, { force: true });
}
