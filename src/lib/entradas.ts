// Funções de apoio às páginas de entrada.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import type { Autor, Entrada, Lingua } from './dados';
import { PREFIXO, formatarData, textos } from './textos';

// Endereço de uma entrada: o português mantém o endereço antigo /article/<slug>.
export function urlEntrada(e: Pick<Entrada, 'slug' | 'traducoes'>, l: Lingua): string {
  if (l === 'pt') return `/article/${e.slug}/`;
  const t = e.traducoes.find((x) => x.lingua === l);
  return `${PREFIXO[l]}/article/${t?.slug || e.slug}/`;
}

// Página de uma palavra-chave, na língua pedida.
export function urlTermo(slug: string, l: Lingua): string {
  return `${PREFIXO[l]}/palavra-chave/${slug}/`;
}

export function temTraducao(e: Entrada, l: Lingua): boolean {
  return l === 'pt' || e.traducoes.some((t) => t.lingua === l);
}

// Conteúdo na língua pedida (ou em português, se não houver tradução).
export function conteudo(e: Entrada, l: Lingua) {
  const t = l === 'pt' ? undefined : e.traducoes.find((x) => x.lingua === l);
  return {
    titulo: t?.titulo || e.titulo,
    corpo: t?.corpo || e.corpo,
    // Nas traduções, só o resumo traduzido (nunca o português numa página inglesa ou espanhola).
    resumo: t ? t.resumo || '' : e.resumo || '',
    traducao: t,
  };
}

// Nas versões traduzidas, as ligações internas apontam para a mesma língua quando existe tradução.
export function ajustarLigacoes(html: string, l: Lingua, comTraducao: Set<string>): string {
  if (l === 'pt') return html;
  return html.replace(/href="\/article\/([^"#?/]+)\/?"/g, (m, slug) =>
    comTraducao.has(slug) ? `href="${PREFIXO[l]}/article/${slug}/"` : m);
}

export function textoSimples(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

export function minutosLeitura(html: string): number {
  return Math.max(1, Math.round(textoSimples(html).split(' ').length / 200));
}

export function excerto(html: string, max = 160): string {
  const t = textoSimples(html);
  if (t.length <= max) return t;
  return t.slice(0, t.lastIndexOf(' ', max)) + '…';
}

// "Rui Carita" -> "CARITA, Rui" (ou o nome de citação registado no Directus).
export function nomeCitacao(a: Autor): string {
  if (a.nomeCitacao) return a.nomeCitacao;
  const partes = a.nome.trim().split(/\s+/);
  if (partes.length < 2) return a.nome.toLocaleUpperCase('pt-PT');
  const apelido = partes.pop() as string;
  return `${apelido.toLocaleUpperCase('pt-PT')}, ${partes.join(' ')}`;
}

// Citação de uma entrada, igual na página da entrada e na página «Como citar».
// Com DOI (a partir de 2027), a citação usa o DOI; as traduções automáticas citam o DOI do original.
// Sem DOI, cada língua cita o endereço da sua própria página. Sem autor, a citação começa no título.
export function citacaoEntrada(e: Entrada, l: Lingua): string {
  const t = textos(l);
  const autores = e.autores.map(nomeCitacao).join(` ${t.citarE} `);
  const data = formatarData(e.dataAtualizacao || e.dataPublicacao, l);
  const doi = e.doi ? `https://doi.org/${e.doi}` : '';
  const endereco = l === 'pt' ? `aprenderamadeira.net/article/${e.slug}` : `aprenderamadeira.net${urlEntrada(e, l)}`;
  return `${autores ? `${autores}, ` : ''}“${conteudo(e, l).titulo}”, Aprender Madeira, APCA${data ? `, ${t.citarAtualizado} ${data}` : ''}. ${doi || `${t.citarDisponivel}: https://${endereco}`}`;
}

// As referências antigas vêm num só bloco, separadas por ponto e vírgula antes de cada apelido.
export function separarReferencias(fontes: { referencia: string }[]): string[] {
  return fontes
    .flatMap((f) => f.referencia.split(/;\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-ZÁÉÍÓÚÂÊÔÃÕÇ'\- ]+,)/))
    .map((r) => r.replace(/<[^>]+>/g, '').trim().replace(/[;.]?$/, '.'))
    .filter((r) => r.length > 3);
}

export interface Citacao { fonte: string; lingua?: string; titulo: string; url: string; ano?: number; tipo?: string }
export interface TrabalhoCientifico { titulo: string; ano?: number; autores: string[]; publicacao?: string; url: string }
export interface Citacoes {
  geradoEm?: string; paginasWikipedia: number; porEntrada: Record<string, Citacao[]>; trabalhosCientificos?: TrabalhoCientifico[];
}

let cacheCitacoes: Promise<Citacoes> | null = null;
export function carregarCitacoes(): Promise<Citacoes> {
  if (!cacheCitacoes) {
    cacheCitacoes = (async () => {
      const ficheiro = process.env.CITACOES_FICHEIRO || 'dados/citacoes.json';
      const base: Citacoes = existsSync(ficheiro)
        ? (JSON.parse(await readFile(ficheiro, 'utf-8')) as Citacoes)
        : { paginasWikipedia: 0, porEntrada: {} };
      // As citações confirmadas pela equipa no Directus aparecem primeiro, antes das da Wikipédia.
      const confirmadas: Record<string, Citacao[]> = {};
      for (const { slug, citacao } of await citacoesConfirmadas()) (confirmadas[slug] ??= []).push(citacao);
      for (const [slug, lista] of Object.entries(confirmadas)) base.porEntrada[slug] = [...lista, ...(base.porEntrada[slug] ?? [])];
      return base;
    })();
  }
  return cacheCitacoes;
}

// Citações confirmadas pela equipa (coleção «citacoes» do Directus, criada a 10/12/2026). O utilizador do site
// só vê as confirmadas de entradas publicadas. Lidas a cada reconstrução; se o Directus falhar, o site continua sem elas.
async function citacoesConfirmadas(): Promise<{ slug: string; citacao: Citacao }[]> {
  const base = process.env.DIRECTUS_URL?.replace(/\/$/, '');
  const chave = process.env.DIRECTUS_TOKEN;
  if (!base || !chave) return [];
  try {
    const p = new URLSearchParams({ limit: '-1', fields: 'referencia,tipo,ano,url,doi,entrada.slug', sort: '-ano' });
    const r = await fetch(`${base}/items/citacoes?${p}`, { headers: { Authorization: `Bearer ${chave}` } });
    if (!r.ok) {
      console.warn(`Citações confirmadas: o Directus respondeu ${r.status}`);
      return [];
    }
    const { data } = (await r.json()) as { data?: any[] };
    return (data ?? [])
      .filter((c) => c.entrada?.slug && c.referencia)
      .map((c) => {
        const doi = c.doi ? String(c.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, '') : '';
        return {
          slug: c.entrada.slug as string,
          citacao: {
            fonte: 'confirmada', titulo: String(c.referencia).trim(),
            url: c.url || (doi ? `https://doi.org/${doi}` : ''),
            ano: c.ano ?? undefined, tipo: c.tipo ?? undefined,
          },
        };
      });
  } catch (erro) {
    console.warn('Citações confirmadas: sem resposta do Directus', (erro as Error).message);
    return [];
  }
}

// Duração em segundos para texto (ex.: 95 → «1:35»; 3725 → «1:02:05»).
export function duracaoTexto(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}
