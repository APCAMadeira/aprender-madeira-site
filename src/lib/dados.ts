// Camada de dados do site.
// Em produção lê o Directus (variáveis DIRECTUS_URL e DIRECTUS_TOKEN, só de leitura).
// Sem essas variáveis usa a amostra em dados/amostra.json, para desenvolvimento.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

export type Lingua = 'pt' | 'en' | 'es';

export interface Autor { nome: string; slug: string; nomeCitacao?: string }
export interface Imagem { id: string; largura?: number; altura?: number; legenda?: string; creditos?: string }
export interface Subtema { slug: string; nome: string; tema: string }
export interface Tema { slug: string; nome: string; total: number; subtemas: { slug: string; nome: string }[] }
export interface Fonte { referencia: string; url?: string }
// Ficheiro de áudio de uma entrada (coleção «multimedia» do Directus), copiado para /audio/ por scripts/audio.mjs.
export interface Audio { id: number; url: string; titulo: string; duracao?: number; creditos?: string; dataGravacao?: string }
// Vídeo de uma entrada (coleção «multimedia», tipo vídeo), num canal da APCA no YouTube ou no Vimeo.
// O site incorpora-o em modo de privacidade reforçada e só carrega o leitor quando o visitante carrega em «Ver».
export interface Video {
  id: number; plataforma: 'youtube' | 'vimeo'; codigo: string; hash?: string; inicio?: number;
  endereco: string; titulo: string; duracao?: number; creditos?: string; dataGravacao?: string;
}
export interface Ligacao { slug: string; titulo: string; tipo: string }
export interface Traducao {
  lingua: 'en' | 'es';
  titulo: string;
  slug: string;
  corpo: string;
  resumo?: string;
  estado: string;
  origem: string;
}
// Palavra-chave aprovada, como etiqueta numa entrada (no máximo 15 por entrada, principais primeiro).
export interface Etiqueta { slug: string; nomes: Record<Lingua, string>; principal: boolean }
// Palavra-chave com página própria: entradas "sobre" (ligações aprovadas) e "também referido em" (propostas).
export interface Termo { slug: string; tipo: string; nomes: Record<Lingua, string>; ordenacao: string; sobre: string[]; referido: string[] }
export interface Entrada {
  slug: string;
  titulo: string;
  tipo: string;
  resumo?: string;
  corpo: string;
  dataPublicacao?: string | null;
  dataAtualizacao?: string | null;
  autores: Autor[];
  categorias: Subtema[];
  imagens: Imagem[];
  fontes: Fonte[];
  relacionadas: Ligacao[];
  traducoes: Traducao[];
  doi?: string;
  etiquetas?: Etiqueta[];
  audios?: Audio[];
  videos?: Video[];
  /** Séculos da entrada (ex.: [19, 20]), para o filtro da pesquisa; vazio quando não tem período. */
  seculos?: number[];
}
export interface FotoAbertura { id: string; legenda: string; alt: string }
export interface Acervo {
  origem: string;
  totais: { entradas: number; biografias: number; autores: number; traducoes: number };
  tipos: Record<string, number>;
  temas: Tema[];
  entradas: Entrada[];
  abertura: FotoAbertura[];
  termos?: Termo[];
}

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, '');
const DIRECTUS_TOKEN = process.env.DIRECTUS_TOKEN;
const MAPA_LINGUAS: Record<string, 'en' | 'es'> = { 'en-GB': 'en', 'en-US': 'en', en: 'en', 'es-ES': 'es', es: 'es' };

let cache: Promise<Acervo> | null = null;

export function carregarAcervo(): Promise<Acervo> {
  if (!cache) cache = DIRECTUS_URL && DIRECTUS_TOKEN ? doDirectus() : daAmostra();
  return cache;
}

async function lerJson<T>(caminho: string): Promise<T | null> {
  if (!existsSync(caminho)) return null;
  return JSON.parse(await readFile(caminho, 'utf-8')) as T;
}

async function daAmostra(): Promise<Acervo> {
  const a = await lerJson<Omit<Acervo, 'abertura'>>('dados/amostra.json');
  if (!a) throw new Error('Falta dados/amostra.json e não há ligação ao Directus.');
  const abertura = (await lerJson<FotoAbertura[]>('dados/abertura.json')) ?? [];
  const entradas = a.entradas.map(completarRelacionadas(a.entradas));
  return { ...a, entradas, abertura };
}

async function api<T>(caminho: string): Promise<T> {
  const r = await fetch(`${DIRECTUS_URL}${caminho}`, { headers: { Authorization: `Bearer ${DIRECTUS_TOKEN}` } });
  if (!r.ok) throw new Error(`Directus respondeu ${r.status} em ${caminho}`);
  return ((await r.json()) as { data: T }).data;
}

const CAMPOS = [
  'id', 'slug', 'titulo', 'tipo', 'resumo', 'corpo', 'data_publicacao', 'data_atualizacao', 'doi', 'seculo_inicio', 'seculo_fim',
  'autores.papel', 'autores.ordem', 'autores.autores_id.nome', 'autores.autores_id.slug', 'autores.autores_id.nome_citacao',
  'categorias.categorias_id.slug', 'categorias.categorias_id.nome', 'categorias.categorias_id.pai.slug',
  'imagens.ordem', 'imagens.legenda', 'imagens.creditos',
  'imagens.directus_files_id.id', 'imagens.directus_files_id.width', 'imagens.directus_files_id.height',
  'fontes.referencia', 'fontes.url', 'fontes.ordem',
  'relacionadas.related_entradas_id.slug', 'relacionadas.related_entradas_id.titulo',
  'relacionadas.related_entradas_id.tipo', 'relacionadas.related_entradas_id.estado',
  'translations.languages_code', 'translations.titulo', 'translations.slug', 'translations.resumo',
  'translations.corpo', 'translations.estado_traducao', 'translations.origem_traducao',
].join(',');

// Lista de séculos entre o inicial e o final (ex.: 18 e 20 → [18, 19, 20]); só com os dois preenchidos.
function seculosDe(inicio: unknown, fim: unknown): number[] {
  const a = Number(inicio), b = Number(fim);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b > 21 || a > b) return [];
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

async function doDirectus(): Promise<Acervo> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const brutas = await api<any[]>(`/items/entradas?limit=-1&filter[estado][_eq]=publicado&fields=${CAMPOS}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cats = await api<any[]>('/items/categorias?limit=-1&sort=ordem&fields=slug,nome,ordem,pai.slug');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entradas: Entrada[] = brutas.map((e: any) => ({
    slug: e.slug,
    titulo: e.titulo,
    tipo: e.tipo,
    resumo: e.resumo ?? '',
    corpo: e.corpo ?? '',
    dataPublicacao: e.data_publicacao,
    dataAtualizacao: e.data_atualizacao,
    doi: e.doi ?? '',
    seculos: seculosDe(e.seculo_inicio, e.seculo_fim),
    autores: (e.autores ?? [])
      .filter((a: any) => a.autores_id)
      .sort((a: any, b: any) => (a.ordem ?? 0) - (b.ordem ?? 0))
      .map((a: any) => ({ nome: a.autores_id.nome, slug: a.autores_id.slug, nomeCitacao: a.autores_id.nome_citacao ?? undefined })),
    categorias: (e.categorias ?? [])
      .filter((c: any) => c.categorias_id?.pai?.slug)
      .map((c: any) => ({ slug: c.categorias_id.slug, nome: c.categorias_id.nome, tema: c.categorias_id.pai.slug })),
    imagens: (e.imagens ?? [])
      .filter((i: any) => i.directus_files_id)
      .sort((a: any, b: any) => (a.ordem ?? 0) - (b.ordem ?? 0))
      .map((i: any) => ({
        id: i.directus_files_id.id, largura: i.directus_files_id.width, altura: i.directus_files_id.height,
        legenda: limparLegenda(i.legenda), creditos: i.creditos ?? '',
      })),
    fontes: (e.fontes ?? [])
      .sort((a: any, b: any) => (a.ordem ?? 0) - (b.ordem ?? 0))
      .map((f: any) => ({ referencia: f.referencia, url: f.url ?? '' })),
    relacionadas: (e.relacionadas ?? [])
      .map((r: any) => r.related_entradas_id)
      .filter((r: any) => r && r.estado === 'publicado')
      .map((r: any) => ({ slug: r.slug, titulo: r.titulo, tipo: r.tipo })),
    traducoes: (e.translations ?? [])
      .filter((t: any) => MAPA_LINGUAS[t.languages_code] && t.corpo)
      .map((t: any) => ({
        lingua: MAPA_LINGUAS[t.languages_code], titulo: t.titulo, slug: t.slug || e.slug,
        corpo: t.corpo, resumo: t.resumo ?? '', estado: t.estado_traducao ?? '', origem: t.origem_traducao ?? '',
      })),
  }));

  const temas: Tema[] = cats.filter((c: any) => !c.pai).map((t: any) => ({
    slug: t.slug, nome: t.nome, total: 0,
    subtemas: cats.filter((s: any) => s.pai?.slug === t.slug).map((s: any) => ({ slug: s.slug, nome: s.nome })),
  }));
  for (const t of temas) t.total = entradas.filter((e) => e.categorias.some((c) => c.tema === t.slug)).length;

  const tipos: Record<string, number> = {};
  for (const e of entradas) tipos[e.tipo] = (tipos[e.tipo] ?? 0) + 1;
  const autores = new Set(entradas.flatMap((e) => e.autores.map((a) => a.slug || a.nome)));

  const audios = await audiosDasEntradas();
  for (const en of entradas) en.audios = audios.get(en.slug) ?? [];
  const videos = await videosDasEntradas();
  for (const en of entradas) en.videos = videos.get(en.slug) ?? [];

  const termos = await palavrasChave(brutas, entradas);

  return {
    origem: 'directus',
    totais: {
      entradas: entradas.length,
      biografias: tipos['biografia'] ?? 0,
      autores: autores.size,
      traducoes: entradas.reduce((n, e) => n + e.traducoes.length, 0),
    },
    tipos,
    temas,
    entradas: entradas.map(completarRelacionadas(entradas)),
    abertura: await fotosAbertura(),
    termos,
  };
}

// Entradas da coleção «Madeira Cultural» (campo «colecao» do Directus). Sem ligação ou permissão, lista vazia.
export async function slugsMadeiraCultural(): Promise<Set<string>> {
  if (!DIRECTUS_URL || !DIRECTUS_TOKEN) return new Set();
  try {
    const lista = await api<{ slug: string }[]>('/items/entradas?limit=-1&filter[estado][_eq]=publicado&filter[colecao][_eq]=madeira_cultural&fields=slug');
    return new Set(lista.map((e) => e.slug));
  } catch {
    return new Set();
  }
}

// Palavras-chave aprovadas e respetivas ligações. As ligações aprovadas dão as etiquetas da entrada e a lista
// "sobre" de cada termo; as ligações em proposta aparecem só na página do termo, em "também referido em"
// (decisão de 05/12/2026). Sem permissão de leitura no Directus, o site continua sem palavras-chave.
async function palavrasChave(brutas: any[], entradas: Entrada[]): Promise<Termo[]> {
  let lista: any[]; let ligacoes: any[];
  try {
    lista = await api<any[]>('/items/palavras_chave?limit=-1&filter[estado][_eq]=aprovada&fields=id,termo,slug,tipo,forma_ordenacao,translations.termo,translations.languages_code');
    ligacoes = await api<any[]>('/items/entradas_palavras_chave?limit=-1&filter[estado][_neq]=rejeitada&fields=entradas_id,palavras_chave_id,relevancia,estado');
  } catch {
    return [];
  }
  const slugEntrada = new Map<number, string>(brutas.map((e: any) => [e.id, e.slug]));
  const porSlug = new Map(entradas.map((e) => [e.slug, e]));
  const termos = new Map<number, Termo>();
  for (const k of lista) {
    const nomes = { pt: k.termo, en: k.termo, es: k.termo } as Record<Lingua, string>;
    for (const t of k.translations ?? []) if (MAPA_LINGUAS[t.languages_code] && t.termo) nomes[MAPA_LINGUAS[t.languages_code]] = t.termo;
    const slug = k.slug || criarSlug(k.termo);
    if (slug) termos.set(k.id, { slug, tipo: k.tipo ?? 'assunto', nomes, ordenacao: k.forma_ordenacao || k.termo, sobre: [], referido: [] });
  }
  const etiquetas = new Map<string, Etiqueta[]>();
  for (const l of ligacoes) {
    const termo = termos.get(l.palavras_chave_id);
    const slug = slugEntrada.get(l.entradas_id);
    if (!termo || !slug || !porSlug.has(slug)) continue;
    if (l.estado === 'aprovada') {
      if (!termo.sobre.includes(slug)) termo.sobre.push(slug);
      const lista = etiquetas.get(slug) ?? [];
      if (!lista.some((x) => x.slug === termo.slug)) lista.push({ slug: termo.slug, nomes: termo.nomes, principal: l.relevancia === 'principal' });
      etiquetas.set(slug, lista);
    } else if (!termo.referido.includes(slug)) {
      termo.referido.push(slug);
    }
  }
  for (const t of termos.values()) t.referido = t.referido.filter((s) => !t.sobre.includes(s));
  for (const e of entradas) {
    e.etiquetas = (etiquetas.get(e.slug) ?? [])
      .sort((a, b) => Number(b.principal) - Number(a.principal) || a.nomes.pt.localeCompare(b.nomes.pt, 'pt'))
      .slice(0, 15);
  }
  // Um slug por termo: se dois termos tiverem o mesmo, fica o que tem mais entradas.
  const unicos = new Map<string, Termo>();
  for (const t of termos.values()) {
    if (!t.sobre.length && !t.referido.length) continue;
    const ja = unicos.get(t.slug);
    if (!ja || ja.sobre.length + ja.referido.length < t.sobre.length + t.referido.length) unicos.set(t.slug, t);
  }
  return [...unicos.values()];
}

function criarSlug(texto: string): string {
  return (texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Fotografias da abertura: a pasta "Abertura do site" no Directus; se não existir, dados/abertura.json.
async function fotosAbertura(): Promise<FotoAbertura[]> {
  try {
    const pastas = await api<{ id: string }[]>('/folders?filter[name][_eq]=Abertura%20do%20site&fields=id');
    if (pastas.length) {
      const ficheiros = await api<{ id: string; title?: string; description?: string }[]>(
        `/files?limit=-1&filter[folder][_eq]=${pastas[0].id}&filter[type][_starts_with]=image&fields=id,title,description`);
      if (ficheiros.length) {
        return ficheiros.map((f) => ({ id: f.id, legenda: f.title ?? '', alt: f.description || f.title || '' }));
      }
    }
  } catch {
    // sem pasta ou sem permissão: usa o ficheiro local
  }
  return (await lerJson<FotoAbertura[]>('dados/abertura.json')) ?? [];
}

function limparLegenda(l?: string | null): string {
  return (l ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

// Se uma entrada não tiver "relacionadas" no Directus, usa as ligações internas do próprio texto.
function completarRelacionadas(todas: Entrada[]) {
  const porSlug = new Map(todas.map((e) => [e.slug, e]));
  return (e: Entrada): Entrada => {
    if (e.relacionadas.length) return e;
    const vistos: Ligacao[] = [];
    for (const m of e.corpo.matchAll(/href="\/article\/([^"#?/]+)/g)) {
      const alvo = porSlug.get(m[1]);
      if (alvo && alvo.slug !== e.slug && !vistos.some((v) => v.slug === alvo.slug)) {
        vistos.push({ slug: alvo.slug, titulo: alvo.titulo, tipo: alvo.tipo });
      }
    }
    return { ...e, relacionadas: vistos.slice(0, 6) };
  };
}

// Larguras geradas para cada imagem (ver scripts/imagens.mjs).
export const LARGURAS = { cartao: 640, grande: 1600, abertura: 1920 } as const;

// Endereço de uma imagem.
// No servidor (IMAGENS_LOCAIS=1) as imagens são copiadas do Directus para o próprio site,
// por isso o Directus nunca fica aberto ao público. Em desenvolvimento usa o Directus diretamente.
export function urlImagem(id: string, largura: number = LARGURAS.grande): string {
  if (process.env.IMAGENS_LOCAIS === '1') return `/imagens/${id}-${largura}.webp`;
  const base = (process.env.ASSETS_URL || DIRECTUS_URL || 'https://cms.aprenderamadeira.net').replace(/\/$/, '');
  return `${base}/assets/${id}?width=${largura}&quality=78&format=webp&withoutEnlargement=true`;
}

// As imagens dentro dos textos apontam para o Directus; no servidor passam a apontar para a cópia local.
export function imagensDoTexto(html: string): string {
  if (process.env.IMAGENS_LOCAIS !== '1') return html;
  return html
    .replace(/https?:\/\/cms\.aprenderamadeira\.net\/assets\/([0-9a-f-]{36})[^"'\s]*/g, `/imagens/$1-${LARGURAS.grande}.webp`)
    .replace(/\s(srcset|sizes)="[^"]*"/g, '');
}

// Extensão do ficheiro de áudio no site (igual à usada por scripts/audio.mjs).
export function extensaoAudio(nome?: string | null, tipo?: string | null): string {
  const e = (nome ?? '').toLowerCase().match(/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/)?.[1];
  if (e) return e;
  const t = tipo ?? '';
  if (/mpeg/.test(t)) return 'mp3';
  if (/mp4|aac/.test(t)) return 'm4a';
  if (/ogg|opus/.test(t)) return 'ogg';
  if (/wav/.test(t)) return 'wav';
  return 'mp3';
}

// Áudios das entradas publicadas. O utilizador do site só vê os ficheiros com direitos confirmados:
// sem isso o ficheiro vem vazio e o áudio fica de fora. Se o Directus falhar, o site continua sem áudio.
async function audiosDasEntradas(): Promise<Map<string, Audio[]>> {
  const mapa = new Map<string, Audio[]>();
  try {
    const p = new URLSearchParams({
      limit: '-1', sort: 'ordem,id', 'filter[tipo][_eq]': 'audio',
      fields: 'id,titulo,duracao_segundos,creditos,data_gravacao,entrada.slug,ficheiro.id,ficheiro.filename_download,ficheiro.type',
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lista = await api<any[]>(`/items/multimedia?${p}`);
    for (const m of lista) {
      if (!m.entrada?.slug || !m.ficheiro?.id) continue;
      const audio: Audio = {
        id: m.id, url: `/audio/${m.ficheiro.id}.${extensaoAudio(m.ficheiro.filename_download, m.ficheiro.type)}`,
        titulo: m.titulo ?? '', duracao: m.duracao_segundos ?? undefined,
        creditos: m.creditos ?? undefined, dataGravacao: m.data_gravacao ?? undefined,
      };
      if (!mapa.has(m.entrada.slug)) mapa.set(m.entrada.slug, []);
      mapa.get(m.entrada.slug)!.push(audio);
    }
  } catch (erro) {
    console.warn('Áudio: não foi possível ler a multimédia do Directus', (erro as Error).message);
  }
  return mapa;
}

// Segundos de uma marca de tempo do YouTube ou do Vimeo: «90», «90s», «1m30s» ou «1h2m3s».
function segundosDe(valor?: string | null): number | undefined {
  if (!valor) return undefined;
  const v = valor.trim().toLowerCase();
  if (/^\d+s?$/.test(v)) return Number(v.replace('s', '')) || undefined;
  const m = v.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !(m[1] || m[2] || m[3])) return undefined;
  return (Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) || undefined;
}

// Lê um endereço do YouTube ou do Vimeo (página, ligação curta ou endereço de incorporação).
// Devolve a plataforma, o código do vídeo, o código privado do Vimeo (vídeos não listados) e o segundo inicial.
// Outros sites, ou endereços que não se percebem, devolvem null e o vídeo fica fora do site.
export function lerEnderecoVideo(endereco?: string | null):
  { plataforma: 'youtube' | 'vimeo'; codigo: string; hash?: string; inicio?: number } | null {
  let u: URL;
  try { u = new URL((endereco ?? '').trim()); } catch { return null; }
  const anfitriao = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const partes = u.pathname.split('/').filter(Boolean);
  const hashT = new URLSearchParams(u.hash.replace(/^#/, '')).get('t');
  if (['youtube.com', 'youtube-nocookie.com', 'youtu.be', 'music.youtube.com'].includes(anfitriao)) {
    let codigo: string | undefined;
    if (anfitriao === 'youtu.be') codigo = partes[0];
    else if (partes[0] === 'watch') codigo = u.searchParams.get('v') ?? undefined;
    else if (['embed', 'shorts', 'live', 'v'].includes(partes[0])) codigo = partes[1];
    if (!codigo || !/^[A-Za-z0-9_-]{11}$/.test(codigo)) return null;
    return { plataforma: 'youtube', codigo, inicio: segundosDe(u.searchParams.get('t') ?? u.searchParams.get('start') ?? hashT) };
  }
  if (anfitriao === 'vimeo.com' || anfitriao === 'player.vimeo.com') {
    const i = partes.findIndex((x) => /^\d{6,}$/.test(x));
    if (i < 0) return null;
    const seguinte = partes[i + 1];
    const hash = u.searchParams.get('h') ?? (seguinte && /^[0-9a-f]{6,}$/i.test(seguinte) ? seguinte : undefined);
    return { plataforma: 'vimeo', codigo: partes[i], hash, inicio: segundosDe(hashT) };
  }
  return null;
}

// Vídeos das entradas publicadas. O utilizador do site só vê os itens de multimédia com direitos confirmados,
// de entradas publicadas. Só entram vídeos do YouTube e do Vimeo; se o Directus falhar, o site continua sem vídeo.
async function videosDasEntradas(): Promise<Map<string, Video[]>> {
  const mapa = new Map<string, Video[]>();
  try {
    const p = new URLSearchParams({
      limit: '-1', sort: 'ordem,id', 'filter[tipo][_eq]': 'video',
      fields: 'id,titulo,url,duracao_segundos,creditos,data_gravacao,entrada.slug',
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lista = await api<any[]>(`/items/multimedia?${p}`);
    for (const m of lista) {
      if (!m.entrada?.slug) continue;
      const lido = lerEnderecoVideo(m.url);
      if (!lido) {
        console.warn(`Vídeo ${m.id}: endereço que não é do YouTube nem do Vimeo, fica fora do site (${m.url ?? 'vazio'})`);
        continue;
      }
      const video: Video = {
        id: m.id, ...lido, endereco: m.url, titulo: m.titulo ?? '', duracao: m.duracao_segundos ?? undefined,
        creditos: m.creditos ?? undefined, dataGravacao: m.data_gravacao ?? undefined,
      };
      if (!mapa.has(m.entrada.slug)) mapa.set(m.entrada.slug, []);
      mapa.get(m.entrada.slug)!.push(video);
    }
  } catch (erro) {
    console.warn('Vídeo: não foi possível ler a multimédia do Directus', (erro as Error).message);
  }
  return mapa;
}
