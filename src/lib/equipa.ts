// Equipa de gestão do Aprender Madeira (dados enviados pelo Giramondu a 06/12/2026).
// Para acrescentar fotografias ou notas curtas, juntar os campos aqui e no componente Equipa.astro.
import type { Lingua } from './dados';

export interface Funcao {
  funcao: Record<Lingua, string>;
  nomes: string[];
  emConstituicao?: boolean;
}

export const EQUIPA: Funcao[] = [
  {
    funcao: { pt: 'Coordenação executiva', en: 'Executive coordination', es: 'Coordinación ejecutiva' },
    nomes: ['João Maurício Marques'],
  },
  {
    funcao: { pt: 'Coordenação científica', en: 'Scientific coordination', es: 'Coordinación científica' },
    nomes: ['Luisa Paolinelli', 'Cristina Trindade'],
  },
  {
    funcao: { pt: 'Equipa de investigação', en: 'Research team', es: 'Equipo de investigación' },
    nomes: [],
    emConstituicao: true,
  },
  {
    funcao: { pt: 'Direção geral', en: 'General management', es: 'Dirección general' },
    nomes: ['Sónia Marques'],
  },
  {
    funcao: { pt: 'Marketing e comunicação', en: 'Marketing and communication', es: 'Marketing y comunicación' },
    nomes: ['Beatriz Oliveira'],
  },
];

export const EM_CONSTITUICAO: Record<Lingua, string> = {
  pt: 'Em constituição',
  en: 'Being formed',
  es: 'En constitución',
};
