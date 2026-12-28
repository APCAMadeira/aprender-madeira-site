#!/usr/bin/env python3
"""Reconstrói o site só quando alguma coisa mudou. Corre a cada 15 minutos (cron).

Compara uma «assinatura» do conteúdo (última alteração e número de registos no Directus)
e a última versão do código no GitHub com a da publicação anterior. Se nada mudou, não faz nada.

Publica primeiro no site de teste e só depois no site público (aprenderamadeira.net). Se a
publicação no teste falhar, o site público fica como está. Cada site tem a sua assinatura,
por isso uma publicação que falhe é repetida na volta seguinte.
"""
import json
import os
import subprocess
import sys
import urllib.request

URL = 'http://127.0.0.1:8055'
TOKEN = open('/opt/aprendermadeira/env/operador.token').read().strip()
SITE = '/opt/aprendermadeira/site'
# (nome, ficheiro da assinatura, variáveis para o publicar.sh); o teste usa os valores por omissão
SITES = [
    ('teste', '/opt/aprendermadeira/site-dados/ultima-assinatura.txt', {}),
    ('publico', '/opt/aprendermadeira/site-dados/ultima-assinatura-publico.txt', {
        'ENV_FILE': '/opt/aprendermadeira/env/site-producao.env',
        'DESTINO': '/home/giramo6/public_html/aprenderamadeira.net',
    }),
]
COLECOES = ['entradas', 'entradas_translations', 'entradas_imagens', 'entradas_categorias',
            'entradas_autores', 'autores', 'categorias', 'fontes', 'citacoes', 'multimedia', 'directus_files']


def resumo(colecao):
    # Os ficheiros (imagens e áudios, incluindo o estado dos direitos) vêm de /files, com modified_on
    base = f'{URL}/files' if colecao == 'directus_files' else f'{URL}/items/{colecao}'
    campo = 'modified_on' if colecao == 'directus_files' else 'date_updated'
    pedido = urllib.request.Request(
        f'{base}?aggregate[max]={campo}&aggregate[count]=id',
        headers={'Authorization': 'Bearer ' + TOKEN})
    try:
        with urllib.request.urlopen(pedido, timeout=30) as r:
            return json.dumps(json.loads(r.read())['data'], sort_keys=True)
    except Exception:
        try:  # coleções sem date_updated: só a contagem
            pedido = urllib.request.Request(f'{base}?aggregate[count]=id',
                                            headers={'Authorization': 'Bearer ' + TOKEN})
            with urllib.request.urlopen(pedido, timeout=30) as r:
                return json.dumps(json.loads(r.read())['data'], sort_keys=True)
        except Exception:
            return f'{colecao}:sem-resposta'


codigo = subprocess.run(['git', '-C', SITE, 'ls-remote', 'origin', 'main'],
                        capture_output=True, text=True).stdout.split('\t')[0]
assinatura = codigo + '|' + '|'.join(resumo(c) for c in COLECOES)

for nome, estado, variaveis in SITES:
    anterior = open(estado).read() if os.path.exists(estado) else ''
    if assinatura == anterior:
        continue
    resultado = subprocess.run(['bash', f'{SITE}/servidor/publicar.sh'], env={**os.environ, **variaveis})
    if resultado.returncode != 0:
        print(f'publicação falhou no site {nome}', file=sys.stderr)
        sys.exit(resultado.returncode)
    os.makedirs(os.path.dirname(estado), exist_ok=True)
    with open(estado, 'w') as f:
        f.write(assinatura)
