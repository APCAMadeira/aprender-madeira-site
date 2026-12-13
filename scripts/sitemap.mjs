// Gera o mapa do site (sitemap.xml) a partir das páginas já construídas em dist/.
// Corre depois do «astro build» (ver servidor/publicar.sh). Não precisa de dependências.
// Variável: SITE_URL (ex.: https://aprenderamadeira.net). Sem ela, usa o site de teste.
// Inclui todas as páginas HTML, menos a página de erro 404.
// Até 45 000 endereços cabe num só ficheiro; acima disso, divide em vários e cria um índice.
import { readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const DIST = 'dist';
const BASE = (process.env.SITE_URL || 'https://teste.aprenderamadeira.net').replace(/\/$/, '');
const MAXIMO = 45000;

function paginas(pasta) {
  const lista = [];
  for (const item of readdirSync(pasta, { withFileTypes: true })) {
    const caminho = join(pasta, item.name);
    if (item.isDirectory()) lista.push(...paginas(caminho));
    else if (item.name.endsWith('.html')) lista.push(caminho);
  }
  return lista;
}

const escapar = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const enderecos = paginas(DIST)
  .map((f) => relative(DIST, f).split(sep).join('/'))
  .filter((f) => f !== '404.html' && !f.startsWith('404/'))
  .map((f) => (f === 'index.html' ? '/' : f.endsWith('/index.html') ? '/' + f.slice(0, -'index.html'.length) : '/' + f))
  .sort()
  .map((p) => escapar(BASE + encodeURI(p)));

const urlset = (lista) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  lista.map((u) => `  <url><loc>${u}</loc></url>`).join('\n') +
  '\n</urlset>\n';

if (enderecos.length <= MAXIMO) {
  writeFileSync(join(DIST, 'sitemap.xml'), urlset(enderecos));
  console.log(`sitemap: ${enderecos.length} endereços em sitemap.xml (${BASE})`);
} else {
  const partes = [];
  for (let i = 0; i < enderecos.length; i += MAXIMO) {
    const nome = `sitemap-${partes.length + 1}.xml`;
    writeFileSync(join(DIST, nome), urlset(enderecos.slice(i, i + MAXIMO)));
    partes.push(nome);
  }
  writeFileSync(
    join(DIST, 'sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      partes.map((n) => `  <sitemap><loc>${BASE}/${n}</loc></sitemap>`).join('\n') +
      '\n</sitemapindex>\n',
  );
  console.log(`sitemap: ${enderecos.length} endereços em ${partes.length} ficheiros, com índice em sitemap.xml (${BASE})`);
}
