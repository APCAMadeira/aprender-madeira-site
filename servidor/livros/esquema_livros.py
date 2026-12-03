#!/usr/bin/env python3
"""Cria no Directus a estrutura da secção Livros (decisão de 02/12/2026).

Coleções:
  livros             ficha de cada obra: dados bibliográficos, origem, direitos, ficheiro, resumo, estado
  autores_livros     autores das obras (com datas de vida, para saber quando entram no domínio público)
  livros_autores     ligação obra <-> autor, com o papel (autor, organizador, tradutor...)
  livros_palavras_chave  ligação obra <-> palavra-chave (a mesma lista das entradas), como nas entradas
  livros_categorias  ligação obra <-> tema/subtema (a mesma árvore das entradas)
  livros_paginas     texto de cada página (OCR), para a pesquisa no Meilisearch

Nada disto fica visível no site: o utilizador só de leitura do site não tem acesso a estas coleções.
Pode correr-se mais do que uma vez: o que já existe fica como está.
Uso (no servidor, como root):  python3.12 servidor/livros/esquema_livros.py
"""
import json
import urllib.error
import urllib.request

URL = 'http://127.0.0.1:8055'
TOKEN = open('/opt/aprendermadeira/env/operador.token').read().strip()


def api(metodo, caminho, dados=None, falhar=True):
    corpo = json.dumps(dados).encode() if dados is not None else None
    pedido = urllib.request.Request(URL + caminho, data=corpo, method=metodo,
                                    headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(pedido, timeout=120) as r:
            texto = r.read()
            return json.loads(texto)['data'] if texto else None
    except urllib.error.HTTPError as e:
        if falhar:
            raise SystemExit(f'ERRO {e.code} em {metodo} {caminho}: {e.read().decode()[:400]}')
        return None


def pt(texto):
    return [{'language': 'pt-PT', 'translation': texto}]


def campo(nome, tipo, rotulo, interface='input', largura='full', nota=None, obrigatorio=False, opcoes=None,
          omissao=None, especial=None, escondido=False, unico=False, display=None, display_options=None, max_len=None):
    esquema = {}
    if omissao is not None:
        esquema['default_value'] = omissao
    if unico:
        esquema['is_unique'] = True
    if max_len:
        esquema['max_length'] = max_len
    if obrigatorio:
        esquema['is_nullable'] = False
    # schema {} (mesmo vazio) cria a coluna na base de dados; schema None seria um campo sem coluna
    return {'field': nome, 'type': tipo, 'schema': esquema, 'meta': {
        'interface': interface, 'width': largura, 'note': nota, 'required': obrigatorio, 'options': opcoes,
        'special': especial, 'hidden': escondido, 'translations': pt(rotulo), 'display': display,
        'display_options': display_options}}


def escolhas(pares):
    return {'choices': [{'value': v, 'text': t} for v, t in pares]}


def id_campo():
    return {'field': 'id', 'type': 'integer', 'schema': {'is_primary_key': True, 'has_auto_increment': True},
            'meta': {'hidden': True, 'readonly': True, 'interface': 'input'}}


def sistema():
    return [
        campo('user_created', 'uuid', 'Criado por', 'select-dropdown-m2o', 'half', especial=['user-created'], escondido=True),
        campo('date_created', 'timestamp', 'Criado em', 'datetime', 'half', especial=['date-created'], escondido=True),
        campo('user_updated', 'uuid', 'Alterado por', 'select-dropdown-m2o', 'half', especial=['user-updated'], escondido=True),
        campo('date_updated', 'timestamp', 'Alterado em', 'datetime', 'half', especial=['date-updated'], escondido=True),
    ]


def colecao(nome, rotulo, icone, nota, campos, modelo=None, escondida=False, grupo=None):
    if api('GET', f'/collections/{nome}', falhar=False):
        print(f'= {nome} já existe')
        return False
    api('POST', '/collections', {'collection': nome, 'schema': {}, 'fields': campos, 'meta': {
        'icon': icone, 'note': nota, 'display_template': modelo, 'hidden': escondida, 'group': grupo,
        'translations': [{'language': 'pt-PT', 'translation': rotulo, 'singular': rotulo, 'plural': rotulo}]}})
    print(f'+ {nome}')
    return True


def campo_novo(colecao_nome, definicao):
    existentes = {f['field'] for f in api('GET', f'/fields/{colecao_nome}')}
    if definicao['field'] not in existentes:
        api('POST', f'/fields/{colecao_nome}', definicao)
        print(f'  + {colecao_nome}.{definicao["field"]}')


def relacao(colecao_nome, campo_nome, relacionada, um_campo=None, juncao=None, ao_apagar='SET NULL'):
    atuais = api('GET', f'/relations/{colecao_nome}') or []
    if any(r['field'] == campo_nome for r in atuais):
        return
    api('POST', '/relations', {'collection': colecao_nome, 'field': campo_nome, 'related_collection': relacionada,
                               'schema': {'on_delete': ao_apagar},
                               'meta': {'one_field': um_campo, 'junction_field': juncao, 'sort_field': None,
                                        'one_deselect_action': 'nullify'}})
    print(f'  ~ relação {colecao_nome}.{campo_nome} -> {relacionada}')


ESTADOS = [('rascunho', 'Rascunho'), ('em_revisao', 'Em revisão'), ('aprovado', 'Aprovado'),
           ('publicado', 'Publicado'), ('arquivado', 'Arquivado')]
DIREITOS = [('por_verificar', 'Por verificar'), ('dominio_publico', 'Domínio público'),
            ('autorizado', 'Autorizado pelo titular'), ('protegido', 'Protegido (só ficha e resumo)')]
ORIGENS = [('internet_archive', 'Internet Archive'), ('hathitrust', 'HathiTrust'), ('google_livros', 'Google Livros'),
           ('bnd', 'Biblioteca Nacional Digital'), ('digitalizacao_apca', 'Digitalização da APCA'),
           ('oferta', 'Oferta ou cedência'), ('outra', 'Outra')]
LINGUAS = [('por', 'Português'), ('eng', 'Inglês'), ('spa', 'Espanhol'), ('fra', 'Francês'), ('deu', 'Alemão'),
           ('ita', 'Italiano'), ('lat', 'Latim'), ('outra', 'Outra')]


def principal():
    # 1. Autores dos livros
    colecao('autores_livros', 'Autores dos livros', 'history_edu',
            'Autores das obras da secção Livros. As datas de vida servem para saber quando a obra entra no domínio público.',
            [id_campo(),
             campo('nome', 'string', 'Nome', largura='half', obrigatorio=True),
             campo('nome_citacao', 'string', 'Nome para citação', largura='half', nota='Ex.: GORDON, John'),
             campo('ano_nascimento', 'integer', 'Ano de nascimento', largura='half'),
             campo('ano_morte', 'integer', 'Ano de morte', largura='half',
                   nota='Em Portugal, a obra entra no domínio público 70 anos depois da morte do autor (art. 31.º do CDADC)'),
             campo('wikidata_id', 'string', 'Wikidata (Q…)', largura='half'),
             campo('viaf', 'string', 'VIAF', largura='half'),
             campo('notas', 'text', 'Notas internas', 'input-multiline')] + sistema(),
            modelo='{{nome}} ({{ano_nascimento}}–{{ano_morte}})')

    # 2. Livros
    colecao('livros', 'Livros', 'auto_stories',
            'Secção Livros: obras sobre a Madeira ou de autores madeirenses. Só as obras em domínio público ou '
            'autorizadas têm texto pesquisável e download; as protegidas ficam só com ficha, resumo e palavras-chave.',
            [id_campo(),
             campo('estado', 'string', 'Estado', 'select-dropdown', 'half', obrigatorio=True, omissao='rascunho',
                   opcoes=escolhas(ESTADOS), display='labels'),
             campo('direitos', 'string', 'Direitos', 'select-dropdown', 'half', obrigatorio=True, omissao='por_verificar',
                   opcoes=escolhas(DIREITOS), display='labels',
                   nota='Só «Domínio público» ou «Autorizado» permitem texto pesquisável e download'),
             campo('titulo', 'string', 'Título', obrigatorio=True),
             campo('subtitulo', 'string', 'Subtítulo'),
             campo('slug', 'string', 'Endereço (slug)', largura='half', unico=True, nota='Ex.: things-seen-in-madeira-1928'),
             campo('ano_publicacao', 'integer', 'Ano de publicação', largura='half'),
             campo('local_publicacao', 'string', 'Local de publicação', largura='half'),
             campo('editora', 'string', 'Editora / tipografia', largura='half'),
             campo('edicao', 'string', 'Edição', largura='half', nota='Ex.: 2.ª edição'),
             campo('volume', 'string', 'Volume', largura='half'),
             campo('paginas_total', 'integer', 'Número de páginas', largura='half'),
             campo('lingua', 'string', 'Língua', 'select-dropdown', 'half', omissao='por', opcoes=escolhas(LINGUAS)),
             campo('isbn', 'string', 'ISBN', largura='half'),
             campo('origem', 'string', 'Origem da cópia digital', 'select-dropdown', 'half', opcoes=escolhas(ORIGENS)),
             campo('identificador_origem', 'string', 'Identificador na origem', largura='half',
                   nota='Ex.: identificador do Internet Archive ou do HathiTrust'),
             campo('url_origem', 'string', 'Endereço na origem', largura='full'),
             campo('direitos_fundamento', 'text', 'Fundamento dos direitos', 'input-multiline',
                   nota='Ex.: autor morreu em 1890; mais de 70 anos (art. 31.º do CDADC). Ou: autorização de … de …'),
             campo('direitos_verificado_em', 'date', 'Direitos verificados em', 'datetime', 'half'),
             campo('direitos_verificado_por', 'uuid', 'Direitos verificados por', 'select-dropdown-m2o', 'half',
                   opcoes={'template': '{{first_name}} {{last_name}}'}),
             campo('ficheiro_pdf', 'uuid', 'Ficheiro PDF', 'file', 'half', especial=['file'],
                   nota='Só para obras pequenas; o normal é o PDF ficar fora do servidor (ver o campo seguinte)'),
             campo('url_ficheiro', 'string', 'Endereço do PDF', largura='half',
                   nota='PDF alojado fora do servidor (ex.: Internet Archive)'),
             campo('texto_estado', 'string', 'Texto pesquisável', 'select-dropdown', 'half', omissao='sem_texto',
                   opcoes=escolhas([('sem_texto', 'Sem texto'), ('ocr_origem', 'OCR da origem'),
                                    ('ocr_apca', 'OCR da APCA'), ('revisto', 'Texto revisto')])),
             campo('resumo', 'text', 'Resumo', 'input-multiline', nota='Até 500 caracteres; feito pelo agente de IA ou por uma pessoa'),
             campo('resumo_origem', 'string', 'Resumo feito por', 'select-dropdown', 'half',
                   opcoes=escolhas([('agente', 'Agente de IA'), ('pessoa', 'Pessoa')])),
             campo('resumo_estado', 'string', 'Estado do resumo', 'select-dropdown', 'half', omissao='proposta',
                   opcoes=escolhas([('proposta', 'Proposta'), ('aprovado', 'Aprovado')])),
             campo('notas_internas', 'text', 'Notas internas (não publicadas)', 'input-multiline')] + sistema(),
            modelo='{{titulo}} ({{ano_publicacao}})')

    # 3. Ligações (tabelas de junção, escondidas no menu)
    colecao('livros_autores', 'Livros: autores', 'import_export', None,
            [id_campo(),
             campo('livros_id', 'integer', 'Livro', escondido=True),
             campo('autores_livros_id', 'integer', 'Autor', escondido=True),
             campo('papel', 'string', 'Papel', 'select-dropdown', 'half', omissao='autor',
                   opcoes=escolhas([('autor', 'Autor'), ('organizador', 'Organizador'), ('tradutor', 'Tradutor'),
                                    ('ilustrador', 'Ilustrador'), ('prefaciador', 'Prefaciador')])),
             campo('ordem', 'integer', 'Ordem', largura='half', escondido=True)], escondida=True)
    colecao('livros_palavras_chave', 'Livros: palavras-chave', 'import_export', None,
            [id_campo(),
             campo('livros_id', 'integer', 'Livro', escondido=True),
             campo('palavras_chave_id', 'integer', 'Palavra-chave', escondido=True),
             campo('relevancia', 'string', 'Relevância', 'select-dropdown', 'half', omissao='referido',
                   opcoes=escolhas([('principal', 'Principal'), ('referido', 'Referido')])),
             campo('origem', 'string', 'Proposta por', 'select-dropdown', 'half', omissao='agente',
                   opcoes=escolhas([('agente', 'Agente de IA'), ('coordenacao', 'Coordenação'), ('autor', 'Autor')])),
             campo('estado', 'string', 'Estado', 'select-dropdown', 'half', omissao='proposta',
                   opcoes=escolhas([('proposta', 'Proposta'), ('aprovada', 'Aprovada'), ('rejeitada', 'Rejeitada')])),
             campo('contexto', 'text', 'Contexto', 'input-multiline')], escondida=True)
    colecao('livros_categorias', 'Livros: temas', 'import_export', None,
            [id_campo(),
             campo('livros_id', 'integer', 'Livro', escondido=True),
             campo('categorias_id', 'integer', 'Tema', escondido=True)], escondida=True)
    colecao('livros_paginas', 'Livros: páginas', 'description',
            'Texto de cada página (OCR), para a pesquisa. Preenchido pelos scripts de importação; não se edita à mão.',
            [id_campo(),
             campo('livro', 'integer', 'Livro', 'select-dropdown-m2o', 'half', obrigatorio=True,
                   opcoes={'template': '{{titulo}} ({{ano_publicacao}})'}),
             campo('pagina', 'integer', 'Página', largura='half', obrigatorio=True),
             campo('texto', 'text', 'Texto (OCR)', 'input-multiline'),
             campo('confianca_ocr', 'float', 'Confiança do OCR (0–1)', largura='half')], modelo='{{livro.titulo}}, p. {{pagina}}')

    # 4. Campos de lista no livro (aliases) e relações
    for nome, rotulo, interface, modelo in (
            ('autores', 'Autores', 'list-m2m', '{{autores_livros_id.nome}}'),
            ('palavras_chave', 'Palavras-chave', 'list-m2m', '{{palavras_chave_id.termo}}'),
            ('categorias', 'Temas', 'list-m2m', '{{categorias_id.nome}}')):
        campo_novo('livros', {'field': nome, 'type': 'alias', 'schema': None, 'meta': {
            'interface': interface, 'special': ['m2m'], 'translations': pt(rotulo), 'width': 'full',
            'options': {'template': modelo, 'enableCreate': nome == 'autores'}}})
    relacao('livros_autores', 'livros_id', 'livros', 'autores', 'autores_livros_id', 'CASCADE')
    relacao('livros_autores', 'autores_livros_id', 'autores_livros', None, 'livros_id', 'CASCADE')
    relacao('livros_palavras_chave', 'livros_id', 'livros', 'palavras_chave', 'palavras_chave_id', 'CASCADE')
    relacao('livros_palavras_chave', 'palavras_chave_id', 'palavras_chave', None, 'livros_id', 'CASCADE')
    relacao('livros_categorias', 'livros_id', 'livros', 'categorias', 'categorias_id', 'CASCADE')
    relacao('livros_categorias', 'categorias_id', 'categorias', None, 'livros_id', 'CASCADE')
    relacao('livros_paginas', 'livro', 'livros', None, None, 'CASCADE')
    relacao('livros', 'ficheiro_pdf', 'directus_files')
    relacao('livros', 'direitos_verificado_por', 'directus_users')
    relacao('livros', 'user_created', 'directus_users')
    relacao('livros', 'user_updated', 'directus_users')
    relacao('autores_livros', 'user_created', 'directus_users')
    relacao('autores_livros', 'user_updated', 'directus_users')

    # 5. Verificação
    for c in ('livros', 'autores_livros', 'livros_autores', 'livros_palavras_chave', 'livros_categorias', 'livros_paginas'):
        campos = [f['field'] for f in api('GET', f'/fields/{c}')]
        print(f'{c}: {len(campos)} campos')
    print('relações do livro:', sorted(r['field'] for r in api('GET', '/relations/livros')))


if __name__ == '__main__':
    principal()
