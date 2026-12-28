#!/bin/bash
# Gera o site a partir do Directus e publica-o na pasta do site.
# Uso (no servidor, como root):  bash servidor/publicar.sh [--semanal]
#   --semanal  também atualiza as citações da Wikipédia (corre uma vez por semana)
# Variáveis opcionais: DESTINO (pasta publicada), ENV_FILE (ficheiro com as chaves),
#   LIMITE (tempo máximo da construção, em segundos; o normal é cerca de 1 minuto).
set -euo pipefail
# Tudo dentro de { ... } para o bash ler o script inteiro antes de o correr
# (o git pull abaixo pode alterar este ficheiro enquanto corre).
{

SITE=/opt/aprendermadeira/site
ENV_FILE=${ENV_FILE:-/opt/aprendermadeira/env/site.env}
DESTINO=${DESTINO:-/home/giramo6/aprendermadeira2026/teste}
PERSISTENTE=/opt/aprendermadeira/site-dados   # imagens copiadas e citações (fora do Git)
REGISTO=/var/log/aprendermadeira-site.log

# Só uma publicação de cada vez (a semanal e a dos 15 minutos esperam uma pela outra)
exec 9>/var/lock/aprendermadeira-site.lock
flock -w 3600 9 || { echo "$(date '+%F %T') outra publicação em curso; desisto" | tee -a "$REGISTO"; exit 1; }

cd "$SITE"
git pull -q --ff-only
mkdir -p "$PERSISTENTE/imagens" "$PERSISTENTE/audio"

PASSOS="npm ci --no-audit --no-fund --loglevel=error"
if [ "${1:-}" = "--semanal" ]; then
  PASSOS="$PASSOS && node scripts/citacoes.mjs"
fi
# pesquisa.mjs envia o texto das entradas ao Meilisearch e apaga de dist/ o ficheiro com os documentos
# sitemap.mjs escreve dist/sitemap.xml com o endereço de SITE_URL
PASSOS="$PASSOS && node scripts/imagens.mjs && node scripts/audio.mjs && npx astro build && node scripts/sitemap.mjs && node scripts/pesquisa.mjs"

# Limite de tempo: a 28/12/2026 o Docker ficou parado cerca de 5 minutos a arrancar o contentor. Se passar
# o limite, a publicação é cancelada, o site fica como estava e a volta seguinte (15 minutos) tenta outra vez.
# O docker rm é preciso porque matar o «docker run» não para o contentor.
if [ "${1:-}" = "--semanal" ]; then LIMITE=${LIMITE:-1800}; else LIMITE=${LIMITE:-600}; fi
CONTENTOR="am-publicar-$$"
CODIGO=0
timeout -k 20 "$LIMITE" docker run --rm --name "$CONTENTOR" --network host --env-file "$ENV_FILE" \
  -v "$SITE":/app -v "$PERSISTENTE":/persistente -w /app node:22-alpine sh -c "$PASSOS" || CODIGO=$?
if [ "$CODIGO" -ne 0 ]; then
  timeout -k 10 60 docker rm -f "$CONTENTOR" >/dev/null 2>&1 || true
  if [ "$CODIGO" -eq 124 ] || [ "$CODIGO" -eq 137 ]; then
    echo "$(date '+%F %T') construção cancelada ao fim de $LIMITE segundos; $DESTINO fica como estava" | tee -a "$REGISTO"
  else
    echo "$(date '+%F %T') construção falhou (código $CODIGO); $DESTINO fica como estava" | tee -a "$REGISTO"
  fi
  exit 1
fi

# Proteção: se o Directus devolver um acervo incompleto, não se apaga o que está publicado
ENTRADAS=$(find "$SITE/dist/article" -mindepth 1 -maxdepth 1 -type d | wc -l)
if [ "$ENTRADAS" -lt "${MINIMO_ENTRADAS:-1000}" ]; then
  echo "$(date '+%F %T') só $ENTRADAS entradas geradas; $DESTINO fica como estava" | tee -a "$REGISTO"
  exit 1
fi

# Os documentos da pesquisa nunca vão para o site público
rm -f "$SITE/dist/pesquisa-documentos.json"

# Páginas do site (sem tocar na proteção do site de teste) e imagens à parte
# --chown: com ficheiros em nome de root, o Apache responde 404 até ao chown final (visto a 28/12/2026)
rsync -a --chown=giramo6:giramo6 --delete --exclude '.htaccess' --exclude '.htpasswd' --exclude '.well-known' --exclude '.user.ini' \
  --exclude 'robots.txt' --exclude 'php.ini' --exclude 'cgi-bin/' --exclude 'imagens/' --exclude 'audio/' \
  "$SITE/dist/" "$DESTINO/"
rsync -a --chown=giramo6:giramo6 "$PERSISTENTE/imagens/" "$DESTINO/imagens/"
# Áudios: --delete para retirar do site os que perderam os direitos ou deixaram de estar no Directus
rsync -a --chown=giramo6:giramo6 --delete "$PERSISTENTE/audio/" "$DESTINO/audio/"
chown -R giramo6:giramo6 "$DESTINO"

echo "$(date '+%F %T') site publicado em $DESTINO ($(git rev-parse --short HEAD))" | tee -a "$REGISTO"
exit 0
}
