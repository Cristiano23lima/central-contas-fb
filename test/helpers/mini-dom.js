// DOM mínimo para rodar de verdade as funções que o agente executa no
// documento: árvore, papéis, rótulos, textos e aria-hidden. Um seletor que ele
// não conhece derruba o teste, em vez de não achar nada em silêncio.
function matchesOne(node, selector) {
  const parts = selector.trim().match(/(?:\[[^\]]*\]|[^\s[])+/g);
  const own = /^(\*|[a-z][a-z0-9]*)?((?:\[[a-z-]+(?:="[^"]*")?\])*)$/.exec(parts.at(-1));
  if (!own) throw Error('Seletor não suportado no teste: ' + selector);
  if (own[1] && own[1] !== '*' && own[1] !== node.tag) return false;
  for (const [, name, value] of own[2].matchAll(/\[([a-z-]+)(?:="([^"]*)")?\]/g)) {
    const actual = node.getAttribute(name);
    if (actual === null || (value !== undefined && actual !== value)) return false;
  }
  if (parts.length === 1) return true;
  const outer = parts.slice(0, -1).join(' ');
  for (let at = node.parentElement; at; at = at.parentElement) if (matchesOne(at, outer)) return true;
  return false;
}
const matches = (node, selector) => selector.split(',').some(part => matchesOne(node, part));

let focused = null;

// Um evento, como onclick, vai junto dos atributos. O resto vira atributo.
export function el(tag, attrs = {}, ...content) {
  const { onclick, ontype, onkey, ...own } = attrs;
  const node = {
    tag, parentElement: null, clicks: 0, value: own.value ?? '',
    children: content.filter(item => typeof item !== 'string'),
    get innerText() {
      return content.map(item => typeof item === 'string' ? item : item.innerText).filter(Boolean).join(' ');
    },
    get textContent() { return node.innerText; },
    get href() { return own.href; },
    get disabled() { return 'disabled' in own; },
    getAttribute: name => own[name] ?? null,
    getClientRects: () => node.closest('[data-hidden]') ? [] : [1],
    checkVisibility: () => true,
    contains(other) { for (let at = other; at; at = at.parentElement) if (at === node) return true; return false; },
    closest(selector) {
      for (let at = node; at; at = at.parentElement) if (matches(at, selector)) return at;
      return null;
    },
    querySelectorAll: selector => node.children.flatMap(child =>
      [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]),
    querySelector: selector => node.querySelectorAll(selector)[0] || null,
    click() { node.clicks++; onclick?.(node); },
    type: text => ontype?.(text, node),
    key: name => onkey?.(name, node),
    // Usados quando a aba não está sendo desenhada.
    scrollIntoView() {},
    focus() { focused = node; },
    dispatchEvent(event) { if (event.type === 'keydown') node.key(event.key); return true; }
  };
  for (const child of node.children) child.parentElement = node;
  return node;
}

// Documento com o corpo pedido. O id fica num atributo comum.
export function documentOf(body) {
  return {
    body, visibilityState: 'visible',
    querySelector: body.querySelector,
    querySelectorAll: body.querySelectorAll,
    execCommand: (command, ui, text) => command === 'insertText' && (focused.type(text), true),
    getElementById: id => body.querySelectorAll('[id]').find(node => node.getAttribute('id') === id) || null
  };
}
