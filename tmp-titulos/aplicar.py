"""Aplica as correções de títulos de 28/12/2026. Sem argumentos só compara; com --gravar altera."""
import json, sys, os, urllib.request
T = open('/opt/aprendermadeira/env/operador.token').read().strip()
D = os.path.dirname(os.path.abspath(__file__))
def api(m, p, c=None):
    r = urllib.request.Request('http://127.0.0.1:8055' + p, method=m, data=json.dumps(c).encode() if c is not None else None,
                               headers={'Authorization': 'Bearer ' + T, 'Content-Type': 'application/json'})
    return json.load(urllib.request.urlopen(r, timeout=60))['data']
E = {str(e['id']): e for e in api('GET', '/items/entradas?limit=-1&fields=id,titulo,slug,estado,translations.id,translations.languages_code,translations.titulo,translations.slug,translations.estado_traducao')}
ed = json.load(open(D + '/ed.json')); plano = []; ja = 0; mal = []
for i, l, antes, novo in ed:
    e = E[i]
    if l == 'pt': col, k, atual = 'entradas', e['id'], e['titulo']
    else:
        t = [t for t in e['translations'] if t['languages_code'][:2] == l]; assert len(t) == 1, (i, l)
        col, k, atual = 'entradas_translations', t[0]['id'], t[0]['titulo']
    if atual == novo: ja += 1
    elif atual.strip() == antes: plano.append((col, k, atual, novo))
    else: mal.append((i, l, atual, antes))
print('a mudar', len(plano), 'ja certos', ja, 'diferentes', len(mal)); [print(' ', m) for m in mal]
if '--gravar' in sys.argv and not mal:
    json.dump({'plano': plano, 'tudo': E}, open('/root/mudanca_2026-12-28/titulos-antes.json', 'x'), ensure_ascii=False)
    for n, (col, k, _, novo) in enumerate(plano, 1):
        r = api('PATCH', f'/items/{col}/{k}?fields=titulo', {'titulo': novo}); assert r['titulo'] == novo, k
    print('gravados', len(plano))
