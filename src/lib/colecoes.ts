// Textos da página das coleções. «brevemente» junta as coleções publicadas pela APCA que ainda não estão neste site.
import type { Lingua } from './dados';

interface Colecao { id: string; nome: string; paragrafos: string[]; volumes?: string[] }
interface TextoColecoes { introducao: string; madeiraCultural: string; brevementeRotulo: string; brevemente: Colecao[] }

export const COLECOES: Record<Lingua, TextoColecoes> = {
  pt: {
    introducao: 'Além das entradas, o Aprender Madeira reúne coleções próprias. Umas já podem ser lidas neste site; outras estão a ser preparadas.',
    madeiraCultural: 'Entradas sobre a vida cultural da região: associações, espaços, artistas, tradições e rotas. Estão integradas no acervo e aparecem também na pesquisa e nos temas.',
    brevementeRotulo: 'Brevemente neste site',
    brevemente: [
      {
        id: 'estudos-insulares', nome: 'Estudos Insulares',
        paragrafos: [
          'Livros sobre autores, temas e problemas da cultura das ilhas, com destaque para a Madeira. A coleção nasceu com o projeto que deu origem ao Aprender Madeira e tem volumes traduzidos para inglês e espanhol.',
          'Um dos volumes é «Que Saber(es) para o Século XXI? História, Cultura e Ciência na Madeira», coordenado por José Eduardo Franco e Cristina Trindade (Esfera do Caos e APCA, 2014).',
        ],
      },
      {
        id: 'banda-desenhada', nome: 'História da Madeira em Quadradinhos',
        paragrafos: ['Banda desenhada para os mais novos sobre episódios da História da Madeira, feita pela APCA com direção artística de Roberto Macedo Alves e desenhos de jovens autores madeirenses. Os volumes tratam de:'],
        volumes: ['a história do vinho da Madeira;', 'o ataque de um submarino alemão ao Funchal, na Primeira Guerra Mundial;', 'o Curral das Freiras.'],
      },
    ],
  },
  en: {
    introducao: 'Alongside its entries, Aprender Madeira has collections of its own. Some can already be read on this site; others are being prepared.',
    madeiraCultural: 'Entries on the cultural life of the region: associations, venues, artists, traditions and routes. They are part of the archive and also appear in search results and under the topics.',
    brevementeRotulo: 'Coming soon to this site',
    brevemente: [
      {
        id: 'estudos-insulares', nome: 'Estudos Insulares (Island Studies)',
        paragrafos: [
          'Books on authors, themes and issues in the culture of islands, with a focus on Madeira. The collection began with the project that gave rise to Aprender Madeira, and some volumes have been translated into English and Spanish.',
          'One of the volumes is “Que Saber(es) para o Século XXI? História, Cultura e Ciência na Madeira” [What Knowledge(s) for the 21st Century? History, Culture and Science in Madeira], edited by José Eduardo Franco and Cristina Trindade (Esfera do Caos and APCA, 2014).',
        ],
      },
      {
        id: 'banda-desenhada', nome: 'História da Madeira em Quadradinhos (History of Madeira in Comics)',
        paragrafos: ['Comics for younger readers about episodes in the History of Madeira, produced by APCA with art direction by Roberto Macedo Alves and drawings by young Madeiran artists. The volumes cover:'],
        volumes: ['the history of Madeira wine;', 'the attack on Funchal by a German submarine during the First World War;', 'Curral das Freiras.'],
      },
    ],
  },
  es: {
    introducao: 'Además de las entradas, Aprender Madeira reúne colecciones propias. Algunas ya pueden leerse en este sitio; otras están en preparación.',
    madeiraCultural: 'Entradas sobre la vida cultural de la región: asociaciones, espacios, artistas, tradiciones y rutas. Forman parte del archivo y aparecen también en la búsqueda y en los temas.',
    brevementeRotulo: 'Próximamente en este sitio',
    brevemente: [
      {
        id: 'estudos-insulares', nome: 'Estudos Insulares (Estudios Insulares)',
        paragrafos: [
          'Libros sobre autores, temas y problemas de la cultura de las islas, con especial atención a Madeira. La colección nació con el proyecto que dio origen a Aprender Madeira y tiene volúmenes traducidos al inglés y al español.',
          'Uno de los volúmenes es «Que Saber(es) para o Século XXI? História, Cultura e Ciência na Madeira» [¿Qué saber(es) para el siglo XXI? Historia, cultura y ciencia en Madeira], coordinado por José Eduardo Franco y Cristina Trindade (Esfera do Caos y APCA, 2014).',
        ],
      },
      {
        id: 'banda-desenhada', nome: 'História da Madeira em Quadradinhos (Historia de Madeira en cómic)',
        paragrafos: ['Cómics para los más jóvenes sobre episodios de la Historia de Madeira, realizados por la APCA con dirección artística de Roberto Macedo Alves y dibujos de jóvenes autores madeirenses. Los volúmenes tratan de:'],
        volumes: ['la historia del vino de Madeira;', 'el ataque de un submarino alemán a Funchal, en la Primera Guerra Mundial;', 'Curral das Freiras.'],
      },
    ],
  },
};
