// Copia para o site os ficheiros de áudio das entradas publicadas.
// No servidor usa só as cópias limpas (sem metadados nem capa) que o importar_metadados.py deixa em
// /persistente/audio-limpo: um áudio sem cópia limpa espera pela execução seguinte e não vai para o site.
// Em desenvolvimento, sem essa pasta, descarrega o ficheiro do Directus tal como está.
// O utilizador do site só vê ficheiros com direitos confirmados, por isso só esses são copiados.
// Apaga da pasta os áudios que deixaram de estar no site (direitos retirados, item apagado, entrada despublicada).
// Uso (no servidor, com DIRECTUS_URL e DIRECTUS_TOKEN): node scripts/audio.mjs
import { copyFile, mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const URL_D = process.env.DIRECTUS_URL?.replace(/\/$/, '');
const TOKEN = process.env.DIRECTUS_TOKEN;
if (!URL_D || !TOKEN) {
  console.error('Faltam DIRECTUS_URL e DIRECTUS_TOKEN.');
  process.exit(1);
}
// No servidor fica ao lado das imagens (/persistente/audio); em desenvolvimento, em public/audio.
const PASTA = process.env.AUDIO_DIR
  || (process.env.IMAGENS_DIR ? join(dirname(process.env.IMAGENS_DIR), 'audio') : 'public/audio');
const LIMPOS = process.env.AUDIO_LIMPO_DIR
  || (process.env.IMAGENS_DIR ? join(dirname(process.env.IMAGENS_DIR), 'audio-limpo') : null);
const tamanho = async (f) => { try { return (await stat(f)).size; } catch { return -1; } };

// Igual a extensaoAudio() em src/lib/dados.ts
function extensao(nome, tipo) {
  const e = (nome ?? '').toLowerCase().match(/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/)?.[1];
  if (e) return e;
  const t = tipo ?? '';
  if (/mpeg/.test(t)) return 'mp3';
  if (/mp4|aac/.test(t)) return 'm4a';
  if (/ogg|opus/.test(t)) return 'ogg';
  if (/wav/.test(t)) return 'wav';
  return 'mp3';
}

let lista;
try {
  const p = new URLSearchParams({
    limit: '-1', 'filter[tipo][_eq]': 'audio',
    fields: 'id,entrada.slug,ficheiro.id,ficheiro.filename_download,ficheiro.type,ficheiro.filesize',
  });
  const r = await fetch(`${URL_D}/items/multimedia?${p}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!r.ok) throw new Error(`Directus respondeu ${r.status}`);
  lista = (await r.json()).data ?? [];
} catch (erro) {
  // Sem resposta do Directus não se apaga nada: o site fica com os áudios que já tinha.
  console.warn('Áudio: não foi possível ler a multimédia;', erro.message);
  process.exit(0);
}

await mkdir(PASTA, { recursive: true });
const queridos = new Map();
for (const m of lista) {
  if (!m.entrada?.slug || !m.ficheiro?.id) continue;
  queridos.set(`${m.ficheiro.id}.${extensao(m.ficheiro.filename_download, m.ficheiro.type)}`, m.ficheiro);
}

let novos = 0, falhas = 0, apagados = 0, aEspera = 0;
for (const [nome, f] of queridos) {
  const destino = join(PASTA, nome);
  if (LIMPOS) {
    const limpo = join(LIMPOS, nome);
    const t = await tamanho(limpo);
    if (t <= 0) { aEspera++; queridos.delete(nome); continue; }
    if ((await tamanho(destino)) !== t) { await copyFile(limpo, destino); novos++; }
    continue;
  }
  try {
    const s = await stat(destino);
    if (s.size > 0 && (!f.filesize || s.size === Number(f.filesize))) continue;
  } catch { /* ainda não existe */ }
  const r = await fetch(`${URL_D}/assets/${f.id}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!r.ok) { falhas++; console.warn(`Áudio: falhou ${f.id} (${r.status})`); continue; }
  const dados = Buffer.from(await r.arrayBuffer());
  if (!dados.length) { falhas++; console.warn(`Áudio: falhou ${f.id} (resposta vazia)`); continue; }
  await writeFile(destino, dados);
  novos++;
}
for (const nome of await readdir(PASTA)) {
  if (!queridos.has(nome)) { await unlink(join(PASTA, nome)); apagados++; }
}
console.log(`${queridos.size} áudios no site; ${novos} novos; ${apagados} retirados; ${aEspera} à espera da cópia limpa; ${falhas} falhas.`);
