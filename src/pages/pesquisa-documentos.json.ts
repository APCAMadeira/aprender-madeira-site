// Documentos para o Meilisearch: uma linha por entrada e por língua, com o texto completo.
// O ficheiro é gerado na construção, enviado ao Meilisearch por scripts/pesquisa.mjs
// e apagado de dist/ antes de o site ser publicado (não fica público).
import type { Lingua } from '../lib/dados';
import { carregarAcervo } from '../lib/dados';
import { conteudo, excerto, temTraducao, textoSimples, urlEntrada } from '../lib/entradas';
import { LINGUAS } from '../lib/textos';
import { tituloApresentacao } from '../lib/titulos';

export async function GET() {
  const acervo = await carregarAcervo();
  const documentos = [];
  for (const e of acervo.entradas) {
    for (const l of LINGUAS as Lingua[]) {
      if (!temTraducao(e, l)) continue;
      const c = conteudo(e, l);
      documentos.push({
        id: `${l}-${e.slug}`.replace(/[^A-Za-z0-9_-]/g, '_'),
        l,
        s: e.slug,
        u: urlEntrada(e, l),
        t: tituloApresentacao(c.titulo, e.tipo, l !== 'pt'),
        k: e.tipo,
        a: e.autores.map((a) => a.nome).join(', '),
        r: excerto(c.resumo || c.corpo, 200),
        texto: textoSimples(c.corpo),
        temas: [...new Set(e.categorias.map((x) => x.tema))],
        subtemas: e.categorias.map((x) => x.slug),
        sec: e.seculos ?? [],
      });
    }
  }
  return new Response(JSON.stringify(documentos), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
