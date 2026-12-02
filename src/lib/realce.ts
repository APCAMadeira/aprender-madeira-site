// Destaque da palavra pesquisada (corre no browser do leitor).
// Ignora maiúsculas e acentos: «funchal» encontra «Funchal», «conceicao» encontra «Conceição».
// Só marca no início das palavras («sé» não marca o meio de «século»), mas aceita o resto da palavra
// («levada» marca «levadas»).

const IGNORAR = new Set([
  'a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'no', 'na', 'nos', 'nas', 'um', 'uma', 'por', 'para',
  'the', 'of', 'and', 'in', 'on', 'to', 'y', 'el', 'la', 'los', 'las', 'del', 'en', 'con',
]);

export const semAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Palavras a marcar, das mais compridas para as mais curtas (para «Machico» ganhar a «Mach»).
export function termosDaPesquisa(q: string): string[] {
  const todas = semAcentos(q).split(/[\s,;:.!?«»"“”()]+/).filter(Boolean);
  const uteis = todas.filter((t) => t.length >= 2 && !IGNORAR.has(t));
  return [...new Set(uteis.length ? uteis : todas)].sort((a, b) => b.length - a.length);
}

const LETRA = /[\p{L}\p{N}]/u;

// Intervalos [início, fim) do texto original onde aparecem os termos.
export function intervalos(texto: string, termos: string[]): [number, number][] {
  if (!termos.length || !texto) return [];
  let norm = '';
  const mapa: number[] = [];
  for (let i = 0; i < texto.length; i++) {
    for (const c of semAcentos(texto[i])) {
      norm += c;
      mapa.push(i);
    }
  }
  const achados: [number, number][] = [];
  for (const t of termos) {
    let i = norm.indexOf(t);
    while (i !== -1) {
      if (i === 0 || !LETRA.test(norm[i - 1])) achados.push([mapa[i], mapa[i + t.length - 1] + 1]);
      i = norm.indexOf(t, i + 1);
    }
  }
  achados.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const juntos: [number, number][] = [];
  for (const [a, b] of achados) {
    const ultimo = juntos[juntos.length - 1];
    if (ultimo && a <= ultimo[1]) ultimo[1] = Math.max(ultimo[1], b);
    else juntos.push([a, b]);
  }
  return juntos;
}

function marca(texto: string): HTMLElement {
  const m = document.createElement('mark');
  m.className = 'realce';
  m.textContent = texto;
  return m;
}

// Texto simples -> fragmento com <mark> (para os resultados da pesquisa).
export function fragmentoRealcado(texto: string, termos: string[]): DocumentFragment {
  const f = document.createDocumentFragment();
  let pos = 0;
  for (const [a, b] of intervalos(texto, termos)) {
    if (a > pos) f.append(texto.slice(pos, a));
    f.append(marca(texto.slice(a, b)));
    pos = b;
  }
  if (pos < texto.length) f.append(texto.slice(pos));
  return f;
}

// Marca os termos dentro de um elemento da página; devolve as marcas por ordem.
export function realcarElemento(raiz: Element, termos: string[]): HTMLElement[] {
  const nos: Text[] = [];
  const percurso = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('script, style, mark, button')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = percurso.nextNode(); n; n = percurso.nextNode()) nos.push(n as Text);
  const marcas: HTMLElement[] = [];
  for (const no of nos) {
    const texto = no.data;
    const lista = intervalos(texto, termos);
    if (!lista.length) continue;
    const f = document.createDocumentFragment();
    let pos = 0;
    for (const [a, b] of lista) {
      if (a > pos) f.append(texto.slice(pos, a));
      const m = marca(texto.slice(a, b));
      marcas.push(m);
      f.append(m);
      pos = b;
    }
    if (pos < texto.length) f.append(texto.slice(pos));
    no.replaceWith(f);
  }
  return marcas;
}

// Tira as marcas e devolve o texto original.
export function tirarRealce(raizes: Element[]) {
  for (const raiz of raizes) {
    raiz.querySelectorAll('mark.realce').forEach((m) => m.replaceWith(document.createTextNode(m.textContent ?? '')));
    raiz.normalize();
  }
}
