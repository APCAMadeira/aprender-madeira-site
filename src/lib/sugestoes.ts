// Sugestões enquanto se escreve, em qualquer caixa de pesquisa do site (corre no browser).
// Pede ao Meilisearch os títulos que melhor correspondem ao que já está escrito e mostra-os numa lista
// por baixo da caixa. Setas para escolher, Enter para abrir, Esc para fechar. Sem Meilisearch, não faz nada.

interface Opcoes { url: string; chave?: string; lingua: string; vazio?: string }
interface Sugestao { t: string; u: string; k?: string }

let contador = 0;

export function ligarSugestoes(campo: HTMLInputElement, o: Opcoes) {
  if (!o.url || campo.dataset.sugestoes) return;
  campo.dataset.sugestoes = '1';
  const form = campo.form;
  if (form) form.classList.add('com-sugestoes');
  const id = `sugestoes-${++contador}`;
  const lista = document.createElement('ul');
  lista.id = id;
  lista.className = 'sugestoes';
  lista.setAttribute('role', 'listbox');
  lista.hidden = true;
  (form ?? campo.parentElement)?.append(lista);
  campo.setAttribute('role', 'combobox');
  campo.setAttribute('aria-autocomplete', 'list');
  campo.setAttribute('aria-controls', id);
  campo.setAttribute('aria-expanded', 'false');
  campo.autocomplete = 'off';

  let itens: Sugestao[] = [];
  let ativo = -1;
  let pedido = 0;
  let espera: ReturnType<typeof setTimeout> | undefined;

  const fechar = () => {
    lista.hidden = true;
    campo.setAttribute('aria-expanded', 'false');
    campo.removeAttribute('aria-activedescendant');
    ativo = -1;
  };
  const marcar = (i: number) => {
    ativo = i;
    lista.querySelectorAll('[role=option]').forEach((li, n) => li.setAttribute('aria-selected', String(n === i)));
    if (i >= 0) campo.setAttribute('aria-activedescendant', `${id}-${i}`);
    else campo.removeAttribute('aria-activedescendant');
  };
  const abrir = (s: Sugestao) => {
    location.href = `${s.u}?q=${encodeURIComponent(campo.value.trim())}`;
  };

  async function procurar() {
    const q = campo.value.trim();
    if (q.length < 2) return fechar();
    const meu = ++pedido;
    try {
      const cabecalhos: Record<string, string> = { 'Content-Type': 'application/json' };
      if (o.chave) cabecalhos.Authorization = `Bearer ${o.chave}`;
      const r = await fetch(`${o.url}/indexes/entradas/search`, {
        method: 'POST', headers: cabecalhos,
        // Só nos títulos: enquanto se escreve, espera-se ver entradas com esse nome
        body: JSON.stringify({ q, limit: 6, filter: `l = ${o.lingua}`, attributesToSearchOn: ['t'], attributesToRetrieve: ['t', 'u', 'k'] }),
      });
      if (!r.ok || meu !== pedido) return;
      itens = ((await r.json()).hits ?? []) as Sugestao[];
    } catch {
      return fechar();
    }
    lista.replaceChildren();
    if (!itens.length) return fechar();
    itens.forEach((s, n) => {
      const li = document.createElement('li');
      li.id = `${id}-${n}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      li.textContent = s.t;
      li.addEventListener('mousedown', (ev) => { ev.preventDefault(); abrir(s); });
      lista.append(li);
    });
    lista.hidden = false;
    campo.setAttribute('aria-expanded', 'true');
    marcar(-1);
  }

  campo.addEventListener('input', () => {
    clearTimeout(espera);
    espera = setTimeout(procurar, 180);
  });
  campo.addEventListener('keydown', (ev) => {
    if (lista.hidden) return;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); marcar(Math.min(ativo + 1, itens.length - 1)); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); marcar(Math.max(ativo - 1, -1)); }
    else if (ev.key === 'Enter' && ativo >= 0) { ev.preventDefault(); abrir(itens[ativo]); }
    else if (ev.key === 'Escape') fechar();
  });
  campo.addEventListener('blur', () => setTimeout(fechar, 150));
}
