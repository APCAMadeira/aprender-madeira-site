#!/usr/bin/env python3
"""Importa para o Directus as palavras-chave propostas pela IA (lote da API Claude de 01/12/2026).

Lê pk_propostas.json (gerado por pk_analise.py a partir dos resultados do lote, em /root/migracao).
Tudo entra como «proposta», com origem «agente»: nada aparece no site antes de ser aprovado.

- Assuntos: ligados ao termo da lista quando já existe; os termos novos são criados como propostas.
- Nomes em falta (pessoas, lugares, instituições, obras, acontecimentos, períodos): primeiro procura-se
  o termo que já existe, ignorando acentos, maiúsculas, abreviaturas (D., Fr., Pe., S.) e as indicações
  «(concelho)» e «(freguesia)»; quando há mais do que um, fica o concelho ou o do mesmo tipo.
  Só se criam termos novos para nomes que aparecem em MIN_ENTRADAS entradas ou mais; os outros ficam
  numa lista à parte, por decidir.
- Ligações que já existem não se repetem; se a IA marca como «principal» uma ligação proposta por um
  índice ou pelo extrator como «referido», passa a «principal».

Uso (no servidor, como root, em /root/migracao):
  python3.12 importar_propostas_ia.py simular   -> mostra o que faria e grava as listas (não altera nada)
  python3.12 importar_propostas_ia.py aplicar   -> cópia de segurança, importação e registo para desfazer
  python3.12 importar_propostas_ia.py desfazer  -> apaga o que a importação criou e repõe as relevâncias
"""
import collections
import csv
import datetime
import json
import os
import re
import sys
import unicodedata
import urllib.request
import uuid

URL = os.environ.get('DIRECTUS_URL', 'http://127.0.0.1:8055')
TOKEN = open(os.environ.get('TOKEN_FICHEIRO', '/opt/aprendermadeira/env/operador.token')).read().strip()
DIR = os.environ.get('DIR', '/root/migracao')
PROPOSTAS = os.path.join(DIR, 'pk_propostas.json')
HOJE = datetime.date.today().isoformat()
SAIDA = os.path.join(DIR, f'importar_ia_{HOJE}')
REGISTO = os.path.join(DIR, 'importar_ia_registo.json')
MIN_ENTRADAS = int(os.environ.get('MIN_ENTRADAS', '2'))
PASTA_COPIAS = 'pias de seguran'   # «Cópias de segurança» no Directus (procura por parte do nome)

ABREV = {'d': 'd', 'dom': 'd', 'dona': 'd', 'fr': 'fr', 'frei': 'fr', 'pe': 'pe', 'padre': 'pe',
         'dr': 'dr', 'doutor': 'dr', 'sr': 'sr', 'sra': 'sr', 'senhor': 'sr', 'senhora': 'sr',
         's': 's', 'sao': 's', 'sto': 'sto', 'santo': 'sto', 'sta': 'sta', 'santa': 'sta',
         'n': 'n', 'nossa': 'n', 'n.a': 'n', 'gen': 'gen', 'general': 'gen', 'cap': 'cap', 'capitao': 'cap'}
TITULOS = {'d', 'fr', 'pe', 'dr', 'sr', 'gen', 'cap', 'conego', 'professor', 'prof', 'eng'}
ARTIGOS = {'o', 'a', 'os', 'as'}
QUALIFICADOR = re.compile(r'\s*\((concelho|freguesia|ilha|cidade|vila)\)\s*$', re.I)
# tipos que se podem confundir: um edifício pode vir como lugar ou como instituição
GRUPO = {'pessoa': 'pessoa', 'lugar': 'sitio', 'instituicao': 'sitio'}


def api(metodo, caminho, dados=None):
    corpo = json.dumps(dados).encode() if dados is not None else None
    pedido = urllib.request.Request(URL + caminho, data=corpo, method=metodo,
                                    headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(pedido, timeout=300) as r:
        texto = r.read()
        return json.loads(texto)['data'] if texto else None


def enviar_ficheiro(caminho, pasta, titulo):
    """Carrega um ficheiro para a pasta do Directus (multipart)."""
    fronteira = uuid.uuid4().hex
    nome = os.path.basename(caminho)
    partes = []
    for campo, valor in (('folder', pasta), ('title', titulo)):
        partes.append(f'--{fronteira}\r\nContent-Disposition: form-data; name="{campo}"\r\n\r\n{valor}\r\n'.encode())
    partes.append(f'--{fronteira}\r\nContent-Disposition: form-data; name="file"; filename="{nome}"\r\n'
                  f'Content-Type: application/octet-stream\r\n\r\n'.encode())
    partes.append(open(caminho, 'rb').read())
    partes.append(f'\r\n--{fronteira}--\r\n'.encode())
    pedido = urllib.request.Request(URL + '/files', data=b''.join(partes), method='POST',
                                    headers={'Authorization': 'Bearer ' + TOKEN,
                                             'Content-Type': f'multipart/form-data; boundary={fronteira}'})
    with urllib.request.urlopen(pedido, timeout=300) as r:
        return json.loads(r.read())['data']['id']


def sem_acentos(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn')


def chave(s):
    """Forma de comparação: sem acentos, minúsculas, abreviaturas uniformizadas, sem artigo inicial."""
    s = QUALIFICADOR.sub('', s or '')
    palavras = re.findall(r'[a-z0-9]+', sem_acentos(s).lower().replace('-', ' '))
    palavras = [ABREV.get(p, p) for p in palavras]
    while len(palavras) > 1 and palavras[0] in ARTIGOS:
        palavras = palavras[1:]
    return ' '.join(palavras)


def chave_sem_titulo(k):
    palavras = k.split()
    while len(palavras) > 2 and palavras[0] in TITULOS:   # fica sempre com duas palavras ou mais
        palavras = palavras[1:]
    return ' '.join(palavras)


def slugify(s):
    return re.sub(r'[^a-z0-9]+', '-', sem_acentos(s).lower()).strip('-') or 'termo'


def compativel(tipo_ia, tipo_termo):
    if not tipo_termo or tipo_ia == tipo_termo:
        return True
    a, b = GRUPO.get(tipo_ia), GRUPO.get(tipo_termo)
    if a and b:
        return a == b
    return True   # obra, acontecimento, período, assunto: não há conflito claro


def escolher(candidatos, tipo_ia):
    """Entre vários termos com o mesmo nome, prefere o compatível, depois o concelho, depois o mais antigo."""
    bons = [t for t in candidatos if compativel(tipo_ia, t.get('tipo'))]
    if not bons:
        return None
    bons.sort(key=lambda t: (t.get('tipo') != tipo_ia, '(concelho)' not in t['termo'], t['id']))
    return bons[0]


def carregar():
    termos = api('GET', '/items/palavras_chave?limit=-1&fields=id,termo,slug,tipo,estado,origem,variantes')
    ligacoes = api('GET', '/items/entradas_palavras_chave?limit=-1'
                          '&fields=id,entradas_id,palavras_chave_id,relevancia,origem,estado')
    autores = api('GET', '/items/autores?limit=-1&fields=nome,nome_citacao')
    return termos, ligacoes, autores


def chaves_autores(autores):
    """Nomes dos autores do Aprender Madeira (aparecem sobretudo como fonte citada), também na forma «VIEIRA, Alberto»."""
    ks = set()
    for a in autores:
        for nome in (a.get('nome'), a.get('nome_citacao')):
            if not nome:
                continue
            if ',' in nome:
                apelido, resto = nome.split(',', 1)
                nome = f'{resto} {apelido}'
            ks.add(chave(nome))
    ks.discard('')
    return ks


def planear(termos, ligacoes, autores):
    propostas = json.load(open(PROPOSTAS))
    de_autores = chaves_autores(autores)
    por_id = {t['id']: t for t in termos}
    # índice pelo nome completo e índice sem títulos (D., Fr., Pe., Dr.), para «D. Manuel I» = «Manuel I»
    indice, indice_st = collections.defaultdict(dict), collections.defaultdict(dict)
    for t in termos:
        for f in [t['termo']] + list(t.get('variantes') or []):
            k = chave(f)
            if k:
                indice[k][t['id']] = t
                indice_st[chave_sem_titulo(k)][t['id']] = t
    indice = {k: list(v.values()) for k, v in indice.items()}
    indice_st = {k: list(v.values()) for k, v in indice_st.items()}
    # pessoas pelo último nome, para «Zarco» = «João Gonçalves Zarco» quando só há uma
    apelidos = collections.defaultdict(dict)
    for t in termos:
        if t.get('tipo') == 'pessoa':
            k = chave(t['termo']).split()
            if len(k) > 1:
                apelidos[k[-1]][t['id']] = t

    estat = collections.Counter()
    ambiguos = []
    resolvidas = []      # (entrada, termo_id ou chave nova, classe, tipo, relevancia, contexto, forma)
    novos = {}           # chave -> {'formas': Counter, 'tipos': Counter, 'entradas': set, 'classe': ...}
    for p in propostas:
        eid = int(p['entrada'])
        classe = 'assunto' if p['classe'] == 'assunto' else 'nome'
        tipo = 'assunto' if classe == 'assunto' else p['tipo']
        termo = (p['termo'] or '').strip()
        if not termo:
            continue
        tid = p.get('pc')
        if tid and tid in por_id:
            estat[f'{classe}: já na lista (análise)'] += 1
        else:
            tid = None
            k = chave(termo)
            cand = indice.get(k) or []
            via = 'nome igual'
            if not cand and classe == 'nome':
                cand = indice_st.get(chave_sem_titulo(k)) or []
                via = 'sem título'
            if not cand and classe == 'nome' and tipo == 'pessoa' and len(k.split()) == 1 and len(apelidos.get(k, {})) == 1:
                cand = list(apelidos[k].values())
                via = 'só o apelido'
            if cand:
                t = escolher(cand, tipo)
                if t:
                    tid = t['id']
                    estat[f'{classe}: ligado a termo existente ({via})'] += 1
                    if len(cand) > 1:
                        ambiguos.append([termo, tipo, t['termo'], ' | '.join(x['termo'] for x in cand)])
                else:
                    estat[f'{classe}: mesmo nome, tipo diferente (fica como termo novo)'] += 1
            if tid is None and classe == 'nome' and tipo == 'pessoa' and (
                    chave(termo) in de_autores or chave_sem_titulo(chave(termo)) in de_autores):
                estat['nome: autor do Aprender Madeira sem termo próprio (posto de parte)'] += 1
                continue
            if tid is None:
                k = chave(termo)
                n = novos.setdefault((classe, k), {'formas': collections.Counter(), 'tipos': collections.Counter(),
                                                   'entradas': set(), 'classe': classe})
                n['formas'][termo] += 1
                n['tipos'][tipo] += 1
                n['entradas'].add(eid)
                tid = ('novo', classe, k)
        resolvidas.append((eid, tid, classe, tipo, p.get('relevancia') or 'referido', p.get('contexto') or '', termo))

    # «Zurara» junta-se a «Gomes Eanes de Zurara» quando é o único nome novo de pessoa com esse apelido
    por_apelido = collections.defaultdict(list)
    for (classe, k), n in novos.items():
        if classe == 'nome' and n['tipos'].most_common(1)[0][0] == 'pessoa' and len(k.split()) > 1:
            por_apelido[k.split()[-1]].append(k)
    juntar = {}
    for (classe, k), n in list(novos.items()):
        if classe == 'nome' and len(k.split()) == 1 and len(por_apelido.get(k, [])) == 1:
            destino = novos[('nome', por_apelido[k][0])]
            destino['formas'].update(n['formas'])
            destino['entradas'] |= n['entradas']
            juntar[('novo', 'nome', k)] = ('novo', 'nome', por_apelido[k][0])
            del novos[(classe, k)]
            estat['nome: apelido junto ao nome completo'] += sum(n['formas'].values())
    resolvidas = [(r[0], juntar.get(r[1], r[1])) + r[2:] for r in resolvidas]

    # termos novos: assuntos todos; nomes só com MIN_ENTRADAS ou mais entradas
    criar, de_parte = {}, []
    for (classe, k), n in novos.items():
        if classe == 'nome' and len(n['entradas']) < MIN_ENTRADAS:
            de_parte.append(n)
            continue
        formas = sorted(n['formas'].items(), key=lambda f: (' ' not in f[0], -f[1], '.' in f[0], -len(f[0])))
        criar[(classe, k)] = {
            'termo': formas[0][0], 'tipo': n['tipos'].most_common(1)[0][0],
            'variantes': [f for f, _ in formas[1:]] or None, 'entradas': len(n['entradas'])}

    # ligações
    existentes = {(l['entradas_id'], l['palavras_chave_id']): l for l in ligacoes}
    novas, subir = {}, {}
    for eid, tid, classe, tipo, relev, contexto, forma in resolvidas:
        if isinstance(tid, tuple):
            if (tid[1], tid[2]) not in criar:
                estat['nome: só numa entrada (posto de parte)'] += 1
                continue
        else:
            atual = existentes.get((eid, tid))
            if atual:
                if (relev == 'principal' and atual['relevancia'] != 'principal' and atual['estado'] == 'proposta'
                        and atual['origem'] in ('indice', 'extrator', 'agente')):
                    subir[atual['id']] = atual['relevancia']
                else:
                    estat['ligação já existia'] += 1
                continue
        par = (eid, tid)
        if par in novas:
            if relev == 'principal':
                novas[par]['relevancia'] = 'principal'
            continue
        novas[par] = {'entradas_id': eid, 'tid': tid, 'relevancia': relev, 'contexto': contexto[:1000] or None}
    return estat, ambiguos, criar, de_parte, novas, subir


def gravar_listas(ambiguos, criar, de_parte):
    os.makedirs(SAIDA, exist_ok=True)
    with open(os.path.join(SAIDA, 'termos_novos.csv'), 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        w.writerow(['classe', 'termo', 'tipo', 'entradas', 'variantes'])
        for (classe, _), c in sorted(criar.items(), key=lambda x: (x[0][0], -x[1]['entradas'], x[1]['termo'])):
            w.writerow([classe, c['termo'], c['tipo'], c['entradas'], ' | '.join(c['variantes'] or [])])
    with open(os.path.join(SAIDA, 'nomes_numa_so_entrada.csv'), 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        w.writerow(['nome', 'tipo', 'entrada (id)'])
        for n in sorted(de_parte, key=lambda n: n['formas'].most_common(1)[0][0]):
            w.writerow([n['formas'].most_common(1)[0][0], n['tipos'].most_common(1)[0][0],
                        ', '.join(str(e) for e in sorted(n['entradas']))])
    with open(os.path.join(SAIDA, 'nomes_com_mais_de_um_termo.csv'), 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        w.writerow(['nome proposto', 'tipo', 'ligado a', 'termos com o mesmo nome'])
        vistos = set()
        for a in ambiguos:
            if tuple(a) not in vistos:
                vistos.add(tuple(a))
                w.writerow(a)


def resumo(estat, ambiguos, criar, de_parte, novas, subir):
    for k, v in sorted(estat.items()):
        print(f'  {k}: {v}')
    c = collections.Counter(classe for (classe, _) in criar)
    print(f'termos novos a criar: {dict(c)} (nomes só se em {MIN_ENTRADAS}+ entradas)')
    print(f'nomes numa só entrada, postos de parte: {len(de_parte)} nomes')
    print(f'ligações novas: {len(novas)} (principal: {sum(1 for n in novas.values() if n["relevancia"] == "principal")})')
    print(f'ligações que passam a principal: {len(subir)}')
    print(f'nomes com mais de um termo possível: {len(set(map(tuple, ambiguos)))}')
    print('nomes novos por tipo:', dict(collections.Counter(c['tipo'] for (classe, _), c in criar.items() if classe == 'nome')))


def aplicar(termos, ligacoes, plano):
    estat, ambiguos, criar, de_parte, novas, subir = plano
    if os.path.exists(REGISTO):
        sys.exit(f'Já existe {REGISTO}: a importação já foi feita. Use «desfazer» antes de repetir.')
    os.makedirs(SAIDA, exist_ok=True)
    # 1. cópia de segurança
    copia = os.path.join(SAIDA, f'{HOJE}_palavras_chave_antes_importacao_ia.json')
    json.dump({'palavras_chave': termos, 'entradas_palavras_chave': ligacoes}, open(copia, 'w'), ensure_ascii=False)
    pastas = api('GET', '/folders?limit=-1&fields=id,name')
    pasta = next((p['id'] for p in pastas if PASTA_COPIAS in p['name']), None)
    if pasta:
        enviar_ficheiro(copia, pasta, f'Palavras-chave antes da importação das propostas da IA ({HOJE})')
        for nome in ('termos_novos.csv', 'nomes_numa_so_entrada.csv', 'nomes_com_mais_de_um_termo.csv'):
            enviar_ficheiro(os.path.join(SAIDA, nome), pasta, f'Importação IA {HOJE}: {nome}')
    print('cópia de segurança:', copia, '(também no Directus)' if pasta else '(pasta do Directus não encontrada)')
    registo = {'data': HOJE, 'termos': [], 'ligacoes': [], 'relevancia_anterior': subir}
    # 2. termos novos
    slugs = {t['slug'] for t in termos if t.get('slug')}
    ids_novos = {}
    itens = list(criar.items())
    for i in range(0, len(itens), 100):
        lote = itens[i:i + 100]
        corpo = []
        for (classe, k), c in lote:
            base = s = slugify(c['termo'])
            n = 2
            while s in slugs:
                s, n = f'{base}-{n}', n + 1
            slugs.add(s)
            corpo.append({'termo': c['termo'], 'slug': s, 'tipo': c['tipo'], 'estado': 'proposta',
                          'origem': 'agente', 'variantes': c['variantes']})
        criados = api('POST', '/items/palavras_chave?fields=id', corpo)
        for ((classe, k), _), cr in zip(lote, criados):
            ids_novos[('novo', classe, k)] = cr['id']
            registo['termos'].append(cr['id'])
        json.dump(registo, open(REGISTO, 'w'))
    print(f'termos criados: {len(registo["termos"])}')
    # 3. ligações novas
    corpo = []
    for n in novas.values():
        tid = ids_novos[n['tid']] if isinstance(n['tid'], tuple) else n['tid']
        corpo.append({'entradas_id': n['entradas_id'], 'palavras_chave_id': tid, 'relevancia': n['relevancia'],
                      'origem': 'agente', 'estado': 'proposta', 'contexto': n['contexto']})
    for i in range(0, len(corpo), 250):
        criadas = api('POST', '/items/entradas_palavras_chave?fields=id', corpo[i:i + 250])
        registo['ligacoes'].extend(c['id'] for c in criadas)
        json.dump(registo, open(REGISTO, 'w'))
    print(f'ligações criadas: {len(registo["ligacoes"])}')
    # 4. relevância «principal»
    ids = list(subir)
    for i in range(0, len(ids), 250):
        api('PATCH', '/items/entradas_palavras_chave', {'keys': ids[i:i + 250], 'data': {'relevancia': 'principal'}})
    print(f'ligações que passaram a principal: {len(ids)}')
    print('registo para desfazer:', REGISTO)


def desfazer():
    registo = json.load(open(REGISTO))
    for i in range(0, len(registo['ligacoes']), 250):
        api('DELETE', '/items/entradas_palavras_chave', registo['ligacoes'][i:i + 250])
    por_valor = collections.defaultdict(list)
    for lid, rel in registo['relevancia_anterior'].items():
        por_valor[rel].append(int(lid))
    for rel, ids in por_valor.items():
        for i in range(0, len(ids), 250):
            api('PATCH', '/items/entradas_palavras_chave', {'keys': ids[i:i + 250], 'data': {'relevancia': rel}})
    for i in range(0, len(registo['termos']), 100):
        api('DELETE', '/items/palavras_chave', registo['termos'][i:i + 100])
    os.rename(REGISTO, REGISTO + '.desfeito')
    print(f'desfeito: {len(registo["ligacoes"])} ligações e {len(registo["termos"])} termos apagados; '
          f'{len(registo["relevancia_anterior"])} relevâncias repostas')


if __name__ == '__main__':
    modo = sys.argv[1] if len(sys.argv) > 1 else 'simular'
    if modo == 'desfazer':
        desfazer()
        sys.exit(0)
    termos, ligacoes, autores = carregar()
    plano = planear(termos, ligacoes, autores)
    gravar_listas(plano[1], plano[2], plano[3])
    resumo(*plano)
    print('listas em', SAIDA)
    if modo == 'aplicar':
        aplicar(termos, ligacoes, plano)
