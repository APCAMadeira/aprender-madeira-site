#!/usr/bin/env python3
"""DOI do Aprender Madeira na Crossref (preparação; o envio só começa em janeiro de 2027).

Esquema (decidido a 01/12/2026): o Aprender Madeira é uma obra de referência (10.PREFIXO/am) e cada
entrada uma «reference_entry»: 10.PREFIXO/am.<número da entrada>.v<versão>. O número é o id da entrada no
Directus, que não muda com o título nem com o endereço. Uma versão principal nova recebe um DOI novo,
ligado à anterior («isVersionOf»). As traduções automáticas não têm DOI próprio.

Uso (no servidor, como root):
  python3.12 servidor/doi/crossref.py campos   -> cria no Directus os campos da versão e do registo
  python3.12 servidor/doi/crossref.py gerar    -> gera os ficheiros XML de depósito (não envia nada)
O prefixo vem de CROSSREF_PREFIXO em /opt/aprendermadeira/env/crossref.env; sem ele usa 10.XXXXX (só para teste).
"""
import datetime
import html
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

URL = 'http://127.0.0.1:8055'
TOKEN = open('/opt/aprendermadeira/env/operador.token').read().strip()
SAIDA = '/root/migracao/crossref'
SITE = 'https://aprenderamadeira.net'
LICENCA = 'https://creativecommons.org/licenses/by-nc/4.0/'
LOTE = 200


def ler_env(caminho):
    if not os.path.exists(caminho):
        return {}
    return dict(l.split('=', 1) for l in open(caminho).read().splitlines() if '=' in l and not l.startswith('#'))


PREFIXO = ler_env('/opt/aprendermadeira/env/crossref.env').get('CROSSREF_PREFIXO', '10.XXXXX').strip()


def api(metodo, caminho, dados=None):
    corpo = json.dumps(dados).encode() if dados is not None else None
    pedido = urllib.request.Request(URL + caminho, data=corpo, method=metodo,
                                    headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(pedido, timeout=120) as r:
            texto = r.read()
            return json.loads(texto)['data'] if texto else None
    except urllib.error.HTTPError as e:
        raise SystemExit(f'ERRO {e.code} em {metodo} {caminho}: {e.read().decode()[:300]}')


def campos():
    """Campos novos: versão da entrada, data do registo do DOI e DOI das traduções revistas."""
    novos = {
        'entradas': [
            {'field': 'versao', 'type': 'integer', 'schema': {'default_value': 1}, 'meta': {
                'interface': 'input', 'width': 'half', 'translations': [{'language': 'pt-PT', 'translation': 'Versão'}],
                'note': 'Sobe 1 numa versão principal (muda factos, conclusões ou autoria): dá um DOI novo. '
                        'Correções pequenas não mudam a versão.'}},
            {'field': 'doi_registado_em', 'type': 'timestamp', 'schema': {}, 'meta': {
                'interface': 'datetime', 'width': 'half', 'readonly': True,
                'translations': [{'language': 'pt-PT', 'translation': 'DOI registado em'}],
                'note': 'Preenchido pelo script de envio à Crossref'}},
        ],
        'entradas_translations': [
            {'field': 'doi', 'type': 'string', 'schema': {}, 'meta': {
                'interface': 'input', 'width': 'half', 'translations': [{'language': 'pt-PT', 'translation': 'DOI'}],
                'note': 'Só nas traduções revistas por uma pessoa'}},
        ],
    }
    for colecao, lista in novos.items():
        existentes = {f['field'] for f in api('GET', f'/fields/{colecao}')}
        for f in lista:
            if f['field'] in existentes:
                print(f'= {colecao}.{f["field"]} já existe')
            else:
                api('POST', f'/fields/{colecao}', f)
                print(f'+ {colecao}.{f["field"]}')
    # versão 1 em todas as entradas que ainda não a têm
    sem = api('GET', '/items/entradas?limit=-1&fields=id&filter[versao][_null]=true')
    for i in range(0, len(sem), 250):
        api('PATCH', '/items/entradas', {'keys': [x['id'] for x in sem[i:i + 250]], 'data': {'versao': 1}})
    print(f'versão 1 posta em {len(sem)} entradas')


def esc(s):
    return html.escape((s or '').strip(), quote=False)


def nome_partes(autor):
    """(nome próprio, apelido) a partir do nome para citação («CARITA, Rui») ou do nome completo."""
    citacao = (autor.get('nome_citacao') or '').strip()
    if ',' in citacao:
        apelido, proprio = [x.strip() for x in citacao.split(',', 1)]
        return proprio, apelido.title() if apelido.isupper() else apelido
    partes = (autor.get('nome') or '').split()
    if len(partes) < 2:
        return '', autor.get('nome') or ''
    return ' '.join(partes[:-1]), partes[-1]


def doi_entrada(e, versao=None):
    return f'{PREFIXO}/am.{e["id"]}.v{versao or e.get("versao") or 1}'


def item_xml(e):
    autores = sorted([a for a in (e.get('autores') or []) if a.get('autores_id')], key=lambda a: a.get('ordem') or 0)
    pessoas = []
    for n, a in enumerate(autores):
        proprio, apelido = nome_partes(a['autores_id'])
        orcid = (a['autores_id'].get('orcid') or '').strip()
        pessoas.append(
            f'<person_name sequence="{"first" if n == 0 else "additional"}" contributor_role="author">'
            + (f'<given_name>{esc(proprio)}</given_name>' if proprio else '')
            + f'<surname>{esc(apelido)}</surname>'
            + (f'<ORCID>https://orcid.org/{esc(orcid)}</ORCID>' if re.fullmatch(r'\d{4}-\d{4}-\d{4}-\d{3}[\dX]', orcid) else '')
            + '</person_name>')
    data = (e.get('data_publicacao') or '')[:10] or datetime.date.today().isoformat()
    ano, mes, dia = data.split('-')
    versao = e.get('versao') or 1
    relacao = ''
    if versao > 1:
        relacao = ('<rel:program><rel:related_item><rel:intra_work_relation relationship-type="isVersionOf" '
                   f'identifier-type="doi">{doi_entrada(e, versao - 1)}</rel:intra_work_relation></rel:related_item></rel:program>')
    resumo = re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', e.get('resumo') or '')).strip()
    return (
        '<content_item component_type="reference_entry" language="pt" publication_type="full_text">'
        + (f'<contributors>{"".join(pessoas)}</contributors>' if pessoas else '')
        + f'<titles><title>{esc(e["titulo"])}</title></titles>'
        + (f'<jats:abstract><jats:p>{esc(resumo[:2000])}</jats:p></jats:abstract>' if resumo else '')
        + f'<publication_date media_type="online"><month>{mes}</month><day>{dia}</day><year>{ano}</year></publication_date>'
        + f'<ai:program name="AccessIndicators"><ai:free_to_read/><ai:license_ref applies_to="vor">{LICENCA}</ai:license_ref></ai:program>'
        + relacao
        + f'<doi_data><doi>{doi_entrada(e)}</doi><resource>{SITE}/article/{urllib.parse.quote(e["slug"])}/</resource></doi_data>'
        + '</content_item>')


def lote_xml(entradas, numero):
    agora = datetime.datetime.utcnow()
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<doi_batch version="5.3.1" xmlns="http://www.crossref.org/schema/5.3.1" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
        'xsi:schemaLocation="http://www.crossref.org/schema/5.3.1 https://www.crossref.org/schemas/crossref5.3.1.xsd" '
        'xmlns:jats="http://www.ncbi.nlm.nih.gov/JATS1" xmlns:ai="http://www.crossref.org/AccessIndicators.xsd" '
        'xmlns:rel="http://www.crossref.org/relations.xsd">'
        f'<head><doi_batch_id>am-{agora:%Y%m%d%H%M%S}-{numero:03d}</doi_batch_id><timestamp>{agora:%Y%m%d%H%M%S}</timestamp>'
        '<depositor><depositor_name>APCA</depositor_name><email_address>ca@apca-madeira.org</email_address></depositor>'
        '<registrant>APCA - Agencia de Promocao da Cultura Atlantica</registrant></head>'
        '<body><book book_type="reference"><book_metadata language="pt">'
        '<titles><title>Aprender Madeira</title><subtitle>Dicionário enciclopédico da História e da Cultura da Madeira</subtitle></titles>'
        '<publication_date media_type="online"><year>2015</year></publication_date>'
        '<noisbn reason="monograph"/>'
        '<publisher><publisher_name>APCA — Agência de Promoção da Cultura Atlântica</publisher_name>'
        '<publisher_place>Funchal</publisher_place></publisher>'
        f'<doi_data><doi>{PREFIXO}/am</doi><resource>{SITE}/</resource></doi_data>'
        '</book_metadata>'
        + ''.join(item_xml(e) for e in entradas)
        + '</book></body></doi_batch>\n')


def gerar():
    campos_api = ('id,titulo,slug,resumo,data_publicacao,doi,versao,autores.ordem,'
                  'autores.autores_id.nome,autores.autores_id.nome_citacao,autores.autores_id.orcid')
    entradas = api('GET', f'/items/entradas?limit=-1&sort=id&filter[estado][_eq]=publicado&fields={campos_api}')
    os.makedirs(SAIDA, exist_ok=True)
    ficheiros = []
    for n, i in enumerate(range(0, len(entradas), LOTE), start=1):
        caminho = os.path.join(SAIDA, f'deposito_{datetime.date.today():%Y%m%d}_{n:02d}.xml')
        with open(caminho, 'w', encoding='utf-8') as f:
            f.write(lote_xml(entradas[i:i + LOTE], n))
        ficheiros.append(caminho)
    sem_autor = sum(1 for e in entradas if not any(a.get('autores_id') for a in e.get('autores') or []))
    print(f'{len(entradas)} entradas em {len(ficheiros)} ficheiros, prefixo {PREFIXO} (sem envio)')
    print(f'exemplo de DOI: {doi_entrada(entradas[0])} -> {SITE}/article/{entradas[0]["slug"]}/')
    print(f'entradas sem autor: {sem_autor}; ficheiros em {SAIDA}')


if __name__ == '__main__':
    modo = sys.argv[1] if len(sys.argv) > 1 else ''
    if modo == 'campos':
        campos()
    elif modo == 'gerar':
        gerar()
    else:
        print(__doc__)
