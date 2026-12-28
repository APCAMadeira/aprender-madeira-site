// Listas de entradas (Pessoas, Lugares, A–Z, Temas), iguais nas três línguas.
import type { Acervo, Entrada, Lingua, Tema } from './dados';
import { conteudo } from './entradas';
import { PREFIXO, nomeSubtema, textos } from './textos';

/** Endereços da mesma página nas três línguas, para o seletor de língua. */
export function nasTresLinguas(caminho: string): Record<Lingua, string> {
  return { pt: `${PREFIXO.pt}${caminho}`, en: `${PREFIXO.en}${caminho}`, es: `${PREFIXO.es}${caminho}` };
}

export function gruposLugares(acervo: Acervo, l: Lingua) {
  const t = textos(l);
  return [
    { id: 'lugares', titulo: t.lugares, entradas: acervo.entradas.filter((e) => e.tipo === 'lugar') },
    { id: 'edificios', titulo: t.edificios, entradas: acervo.entradas.filter((e) => e.tipo === 'edificio') },
    { id: 'rotas', titulo: t.rotas, entradas: acervo.entradas.filter((e) => e.tipo === 'rota') },
  ].filter((g) => g.entradas.length > 0);
}

/** Grupos por letra inicial do título na língua da página; números e sinais ficam no fim. */
export function gruposAZ(acervo: Acervo, l: Lingua) {
  const grupos = new Map<string, Entrada[]>();
  for (const e of acervo.entradas) {
    const c = conteudo(e, l).titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^[^\p{L}\p{N}]+/u, '').charAt(0).toUpperCase();
    const letra = /[A-Z]/.test(c) ? c : 'outros';
    grupos.set(letra, [...(grupos.get(letra) ?? []), e]);
  }
  return [...grupos.entries()]
    .sort(([a], [b]) => (a === 'outros' ? 1 : b === 'outros' ? -1 : a.localeCompare(b)))
    .map(([letra, entradas]) => ({ id: letra, titulo: letra === 'outros' ? textos(l).outrosSinais : letra, entradas }));
}

export function gruposTema(acervo: Acervo, tema: Tema, l: Lingua) {
  return tema.subtemas
    .map((s) => ({ id: s.slug, titulo: nomeSubtema(s.nome, l), entradas: acervo.entradas.filter((e) => e.categorias.some((c) => c.slug === s.slug)) }))
    .filter((g) => g.entradas.length > 0);
}
