import { PageContentTimeout, visitPage } from '../navigation.mjs';

const listUrl = 'https://www.facebook.com/pages/?category=your_pages';
const createUrl = 'https://www.facebook.com/pages/creation/';
export const pageRenderWait = { contentTimeout: 6000 };

// Executada no documento. A aba só desenha quadros quando está visível.
export function pageRenders() {
  return new Promise(resolve => {
    if (document.visibilityState !== 'visible') return resolve(false);
    const timer = setTimeout(() => resolve(false), 1500);
    requestAnimationFrame(() => { clearTimeout(timer); resolve(true); });
  });
}

// Clique e digitação reais do Puppeteer esperam a aba desenhar. Com a aba
// atrás de outra ou a janela minimizada, o comando fica preso até expirar
// (45 s) e nada acontece. Traga a aba à frente e confira antes de agir.
export async function ensureRendering(page) {
  await Promise.resolve().then(() => page.bringToFront()).catch(() => {});
  try {
    const cdp = await page.createCDPSession();
    try {
      const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
      if (bounds?.windowState === 'minimized') {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      }
    } finally {
      await cdp.detach().catch(() => {});
    }
  } catch { /* Navegador sem acesso às janelas. */ }
  return await Promise.resolve().then(() => page.evaluate(pageRenders)).catch(() => false) === true;
}

// Sem desenho, o clique e o texto vão pelo próprio documento, que não
// depende de quadros. O texto entra como digitação do navegador.
export async function press(page, el) {
  if (await ensureRendering(page)) return el.click();
  await el.evaluate(node => { node.scrollIntoView({ block: 'center' }); node.click(); });
}

// Substituir: um campo comum é selecionado com select(). O editor de post do
// Facebook ignora selectAll e a seleção do documento seguida de delete
// (testado no Dolphin, 20/12/2026). Com a aba desenhando, ele é limpo por
// Ctrl+A e Backspace; sem desenho, a seleção do documento só vale depois de
// uma pausa, e o texto entra no lugar dela.
export async function write(page, el, text, { replace = false } = {}) {
  const rendering = await ensureRendering(page);
  const kind = replace ? await el.evaluate(node => {
    node.focus();
    if (typeof node.select !== 'function') return 'editor';
    node.select();
    return 'field';
  }) : null;
  if (kind === 'editor' && !rendering) {
    return el.evaluate(async (node, value) => {
      node.focus();
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      await new Promise(resolve => setTimeout(resolve, 150));
      document.execCommand('insertText', false, value);
    }, text);
  }
  if (kind === 'editor') {
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
  }
  if (rendering) return el.type(text);
  await el.evaluate((node, value) => {
    node.focus();
    document.execCommand('insertText', false, value);
  }, text);
}

export async function enter(page, el) {
  if (await ensureRendering(page)) return el.press('Enter');
  await el.evaluate(node => {
    const key = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    const go = node.dispatchEvent(new KeyboardEvent('keydown', key));
    node.dispatchEvent(new KeyboardEvent('keyup', key));
    if (go) node.form?.requestSubmit?.();
  });
}
const clean = text => typeof text === 'string' ? text.normalize('NFC').trim().replace(/\s+/g, ' ') : '';

// As opções de categoria aparecem no idioma da tela do Facebook (atributo lang
// da página), que pode ser outro que o das publicações: a FB-001 tem a tela
// em português e o público em inglês. Categoria livre ou idioma sem tradução
// usa o rótulo enviado pela Central.
export function categoryLabel(plan, screen) {
  const lang = String(screen || '').slice(0, 2).toLowerCase();
  return clean(plan.page_category_labels?.[lang]) || clean(plan.page_category_label || plan.page_category);
}
export const sameName = (a,b) => !!clean(a) && clean(a).toLowerCase() === clean(b).toLowerCase();

// Cadastros antigos guardavam apenas o nome neste campo. Ele só serve para
// procurar uma Página existente, nunca como ID, URL ou permissão de criar.
export function legacyPageName(value) {
  const text = clean(value);
  return text.length <= 200 && /\p{L}/u.test(text) && /^[\p{L}\p{M}\p{N} '&’_-]+$/u.test(text) &&
    !/^(?:nenhuma?|não|sem página|null|undefined|https?|www)$/i.test(text) ? text : '';
}

// Um ID por si só também pode ser de uma pessoa. Só o aceitamos junto à lista
// de Páginas gerenciadas e aos controles de administração da Página de destino.
export function pageId(value) {
  if (typeof value !== 'string') return null;
  if (/^[1-9]\d{4,19}$/.test(value)) return value;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!['https://www.facebook.com','https://facebook.com','https://m.facebook.com'].includes(url.origin)
      || url.username || url.password || url.protocol !== 'https:' || url.searchParams.has('modal')) return null;
  const id = url.pathname === '/profile.php' && url.searchParams.getAll('id').length === 1
    ? url.searchParams.get('id') : url.pathname.match(/^\/(?:people\/[^/]+\/)?(\d+)\/?$/)?.[1];
  return /^[1-9]\d{4,19}$/.test(id || '') ? id : null;
}

export function pageLink(id) {
  if (!id || pageId(id) !== id) throw Error('ID de Página inválido.');
  return 'https://www.facebook.com/profile.php?id=' + id;
}

// Executada no documento. Não leia resultados de pesquisa, sugestões ou feed.
export function managedList(name, diagnostic = false) {
  // waitForFunction deve continuar aguardando enquanto não houver evidência.
  // Na última leitura, devolva somente o motivo, sem HTML ou dados do perfil.
  const pending = reason => diagnostic ? {reason} : false;
  if (location.origin !== 'https://www.facebook.com' || !/^\/pages\/?$/.test(location.pathname) ||
      new URL(location.href).searchParams.getAll('category').join(',') !== 'your_pages') return pending('route');
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[aria-hidden="true"]') &&
    (!el.checkVisibility || el.checkVisibility({visibilityProperty:true,opacityProperty:true}));
  const norm = s => (s || '').normalize('NFC').replace(/[\u200b\u200e\u200f\ufeff]/g,'').trim().replace(/\s+/g,' ').toLowerCase();
  const label = el => norm(el.innerText || el.getAttribute('aria-label'));
  const selector = 'main,[role="main"]';
  const excluded = 'article,[role="article"],[role="feed"],[role="navigation"],nav,aside,[role="complementary"],[role="dialog"]';
  // A tela personalizada diz “Páginas que <nome do perfil> gerencia”.
  const title = /^(?:páginas que (?:[\p{L}\p{M} .’'-]{1,90} )?(?:gerencia|administra|gere|geres|administras)|páginas gerenciadas por você|pages (?:that )?you manage|pages que vous gérez|pagine che gestisci)(?:\s*\(\d+\))?$/u;
  const suggestion = /^(?:páginas? |pages? |pagine )?(?:sugerid|suggest|recomend|recommend|découvrir|discover|consigliat)/;
  const emptyNotice = /^(?:você (?:ainda )?não (?:tem|gerencia|administra) (?:nenhuma |qualquer )?páginas?(?: para (?:mostrar|gerenciar)| ainda)?|nenhuma página (?:para mostrar|para gerenciar|encontrada)|you (?:don't|do not|don’t) (?:have|manage) any pages(?: yet)?|no pages to (?:show|display|manage)|no (?:tienes|administras) (?:ninguna )?páginas?|vous ne gérez aucune page|non gestisci nessuna pagina)[.!]?$/;
  // O Facebook também usa texto simples e regiões principais aninhadas.
  const markers = [...document.querySelectorAll('h1,h2,h3,[role="heading"],span,div,p')]
    .filter(el => {
      if (el.tagName === 'DIV' && el.childElementCount && !el.hasAttribute('dir') && !el.hasAttribute('role')) return false;
      const text = norm(el.textContent || el.getAttribute('aria-label'));
      return (title.test(text) || suggestion.test(text) || emptyNotice.test(text)) &&
        el.closest(selector) && !el.closest(excluded) && !el.closest('a,button,[role="button"]') && visible(el);
    });
  const header = markers.find(el=>title.test(label(el)));
  const notice = markers.find(el=>emptyNotice.test(label(el)));
  // “Nenhuma página encontrada” também pode ser uma busca sem resultados.
  if (!header && (!notice || !/^(você |you |no tienes |no administras |vous |non gestisci )/.test(label(notice)))) return pending('heading');
  const root = (header || notice).closest(selector);
  const stop = markers.find(el => suggestion.test(label(el)) && (!header || (header.compareDocumentPosition(el) & 4)));
  const within = el => visible(el) && !el.closest(excluded) && (!header || (header.compareDocumentPosition(el) & 4)) &&
    (!stop || (stop.compareDocumentPosition(el) & 2));
  const busy = root.querySelectorAll('[aria-busy="true"],[role="progressbar"]');
  if ([...busy].some(visible) || root.getAttribute?.('aria-busy') === 'true') return pending('loading');
  const links = [...root.querySelectorAll('a[href]')].filter(within);
  const buttons = [...root.querySelectorAll('button,[role="button"]')].filter(within);
  const matchesName = a => [a.innerText,a.getAttribute('aria-label')].some(s => norm(s) === norm(name));
  const count = Number(header ? label(header).match(/\((\d+)\)$/)?.[1] : undefined);
  const empty = count === 0 || (notice && notice.closest(selector) === root && within(notice)) ||
    !!(header && emptyNotice.test(norm(root.innerText)));
  const identity = a => {
    let u;
    try { u = new URL(a.href); } catch { return null; }
    if (u.origin !== 'https://www.facebook.com' || u.username || u.password || u.searchParams.has('modal')) return null;
    const id = u.pathname === '/profile.php' && u.searchParams.getAll('id').length === 1
      ? u.searchParams.get('id') : u.pathname.match(/^\/(?:people\/[^/]+\/)?(\d+)\/?$/)?.[1];
    return /^[1-9]\d{4,19}$/.test(id || '') ? id : null;
  };
  const actions = [...links,...buttons];
  const more = actions.some(a=>/^(?:ver mais|ver todas|see more|see all|show more|mostrar mais)(?: páginas| pages)?$/.test(label(a)));
  const posts = actions.filter(b=>/^(?:criar (?:um |uma )?(?:post|publicação)|create (?:a )?post|crear publicación|créer une publication|crea post)$/.test(label(b)));
  // O avatar duplica o link do título. “Criar post” também pode ser um link
  // numérico, com o ID comercial, diferente do ID do perfil da Página.
  const names = links.filter(a=>label(a) && !posts.includes(a) &&
    !/^(?:foto do perfil da página |profile picture of )/.test(label(a)));
  const matches = header ? names.filter(matchesName) : [];
  const rows = names.filter(identity);
  const ids = new Set(rows.map(identity));
  // A ausência precisa de evidência positiva. Uma página vazia durante a
  // hidratação, um botão "Criar" ou uma lista parcial nunca bastam.
  if (!header && (!empty || links.some(identity) || posts.length || more)) return pending('heading');
  if (empty && (count > 0 || links.some(identity) || posts.length)) return pending('conflict');
  let complete = empty || (count > 0 && ids.size === count);
  if (!matches.length && !complete && Number.isNaN(count) && (ids.size || posts.length)) {
    const nav = [...document.querySelectorAll('nav,[role="navigation"],aside,[role="complementary"]')].filter(visible)
      .find(n=>[...n.querySelectorAll('a[href]')].some(a=>{
        if (!visible(a) || !/^(?:suas páginas|tuas páginas|your pages|tus páginas|vos pages|le tue pagine)\b/.test(label(a))) return false;
        const u = new URL(a.href,location.href);
        return u.origin === location.origin && /^\/pages\/?$/.test(u.pathname) && u.searchParams.get('category') === 'your_pages';
      }));
    if (!nav) return pending('menu');
    const menu = [...nav.querySelectorAll('a[href]')].filter(a=>visible(a) && identity(a));
    const menuIds = new Set(menu.map(identity));
    // Página com nome de usuário no endereço (FB-007: /powerplataformacademiabr)
    // aparece no cartão sem ID. O menu “Suas Páginas” tem o ID: o nome do
    // cartão precisa bater com uma única Página do menu.
    const vanity = names.filter(a=>!identity(a)).map(a=>new Set(menu.filter(m=>label(m) === label(a)).map(identity))).filter(found=>found.size);
    if (vanity.some(found=>found.size !== 1)) return pending('conflict');
    const cards = new Set([...ids,...vanity.map(found=>[...found][0])]);
    complete = posts.length === cards.size && cards.size === menuIds.size && [...cards].every(id=>menuIds.has(id)) &&
      rows.every(row=>menu.some(a=>identity(a) === identity(row) && label(a) === label(row))) &&
      !menu.some(matchesName);
    if (!complete) return pending('conflict');
  }
  if (!matches.length && !complete) return pending(count > 0 ? 'partial' : 'cards');
  return {matches:matches.map(a=>a.href), incomplete:more || (count > 0 && ids.size !== count)};
}

export function choosePage(list, binding) {
  const expected = pageId(binding);
  if (binding && !expected) throw Error('Confira o campo Página vinculada. Informe o ID numérico ou o link do Facebook com esse ID.');
  const ids = new Set(list.matches.map(pageId));
  if (expected && ids.has(expected)) return expected;
  if (expected) throw Error('A Página vinculada não aparece com o nome e o ID esperados nas Páginas gerenciadas. Confira o perfil no Dolphin.');
  if (ids.has(null) || ids.size > 1 || list.incomplete) {
    throw Error('Não foi possível identificar uma única Página por nome e ID. Confira as Páginas gerenciadas e vincule o ID correto.');
  }
  return [...ids][0] || null;
}

// A escolha de Página pública e os termos aparecem em diálogos na raiz do
// Facebook. Nenhum desses passos é o formulário, mesmo com resposta HTTP 200.
export function creationGate() {
  if (location.origin !== 'https://www.facebook.com') return null;
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const text = el => (el.innerText || '').normalize('NFC').replace(/\s+/g,' ').trim();
  for (const dialog of document.querySelectorAll('[role="dialog"],dialog[open]')) {
    if (!visible(dialog)) continue;
    const body = text(dialog);
    if (/Criar nova Página/i.test(body) && /Termos da Página do Facebook/i.test(body) && /Começar/i.test(body)) return 'terms';
    if (/Página pública/i.test(body) && /Atualize seu perfil existente/i.test(body)) return 'choice';
  }
  return null;
}

async function checkCreationGate(page) {
  const gate = await page.evaluate(creationGate);
  if (gate === 'terms') throw Error('O Facebook solicita a revisão dos Termos da Página. Confira a tela “Criar nova Página” no Dolphin. O agente não clicou em “Começar”.');
  if (gate === 'choice') throw Error('O Facebook aguarda a escolha de “Página pública” no Dolphin. Confira essa opção antes de retomar. O perfil existente foi preservado.');
}

// O nome do campo pode estar no label ou em aria-labelledby, sem placeholder.
export function formControl(kind, value) {
  if (location.origin !== 'https://www.facebook.com' || !/^\/pages\/creation\/?$/.test(location.pathname)) return false;
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
    !el.disabled && !el.readOnly &&
    !el.closest('[aria-disabled="true"],[aria-hidden="true"],[inert],aside,[role="complementary"],nav,[role="navigation"],[role="feed"]');
  const one = items => items.length === 1 ? items[0] : false;
  const find = (selector, matches) => one([...document.querySelectorAll(selector)].filter(el => visible(el) && matches(el)));
  if (kind === 'option') return find('[role="option"]', el =>
    norm((el.innerText || el.getAttribute('aria-label') || '').split('\n')[0]) === norm(value));
  if (kind === 'submit') {
    const button = find('button,[role="button"]', el =>
      /^(criar (?:uma )?página|create (?:a )?page|crear (?:una )?página|créer (?:une |la )?page|crea pagina)$/.test(norm(el.innerText || el.getAttribute('aria-label'))));
    if (!button) return false;
    // Na versão nova, o botão fica ativo após adicionar a categoria.
    // O texto da opção popular e o da prévia também aparecem sem seleção: a
    // prova é o marcador “Remover <categoria>” dentro do formulário. O botão
    // pode ficar fora do elemento do formulário (FB-007 e FB-008, 21/12/2026).
    if (norm(button.innerText || button.getAttribute('aria-label')) === 'criar uma página') {
      const chip = find('button,[role="button"]', el => !!el.closest('form,[role="form"]') &&
        norm(el.getAttribute('aria-label') || el.innerText) === 'remover ' + norm(value));
      if (!chip) return false;
    }
    return button;
  }
  const label = kind === 'name' ? /^(nome da página|page name|nombre de la página|nom de la page|nome della pagina|nome|name|nombre|nom)(?:\s*[\n(*]|$)/i
    : /^(?:pesquisar categoria|search categor(?:y|ies)|categoria|categoría|category|catégorie)(?:\s*[\n(*]|$)/i;
  return find('input:not([type]),input[type="text"],input[type="search"],[role="textbox"][contenteditable="true"],input[role="combobox"]', el => {
    const labels = [el.placeholder,el.getAttribute('aria-label'),el.closest('label')?.innerText,
      ...Array.from(el.labels || [],l=>l.innerText), ...(el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.innerText)];
    return el.name === (kind === 'name' ? 'page_name' : 'category') ||
      labels.some(s=>label.test(norm(s?.split('\n')[0])));
  });
}

async function control(page,kind,label,value) {
  try {
    const handle = await page.waitForFunction(formControl,{timeout:12000},kind,value);
    if (handle.asElement()) return handle.asElement();
  } catch (e) { if (e.name !== 'TimeoutError') throw e; }
  await checkCreationGate(page);
  throw Error('Não foi possível identificar ' + label + ' no formulário. Confira a criação da Página no Dolphin.');
}

export async function fillForm(page, name, category) {
  const field = await control(page,'name','o campo de nome');
  await write(page,field,name,{replace:true});
  const read = el => el.value ?? el.innerText;
  if (!sameName(await field.evaluate(read),name)) throw Error('O nome preenchido não corresponde ao nome da Página.');
  const cat = await control(page,'category','o campo de categoria');
  await write(page,cat,category,{replace:true});
  const option = await control(page,'option','a categoria exata "' + category + '"',category);
  await press(page,option);
  const submit = await control(page,'submit','a categoria selecionada e o botão habilitado de criar Página',category);
  if (!sameName(await field.evaluate(read),name)) throw Error('O nome da Página mudou durante o preenchimento.');
  return submit;
}

// O clique só dispara o envio, e sair da tela antes da resposta pode cancelar
// a criação. Espere os pedidos da tela terminarem, sem depender dos textos dela.
export async function waitForSubmit(page) {
  await page.waitForNetworkIdle({ idleTime: 2000, timeout: 30000 }).catch(() => {});
}

export function adminPage(name) {
  const root = document.querySelector('main,[role="main"]');
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true})
    && !el.closest('article,[role="article"],[role="feed"]');
  if (!root || !norm(name)) return false;
  const label = el => norm(el.innerText || el.getAttribute('aria-label'));
  const named = el => visible(el) && label(el) === norm(name);
  const manager = el => visible(el) && /^(editar página|edit page|gerenciar página|manage page|administrar página|editar la página|gérer la page|modifier la page|gestisci pagina|modifica pagina)$/.test(label(el));
  if ([...root.querySelectorAll('h1,[role="heading"][aria-level="1"]')].some(named) &&
      [...document.querySelectorAll('button,[role="button"],a[href],h1,h2,[role="heading"]')].some(manager)) return true;
  // Na nova apresentação o nome é um botão no perfil e um título no menu
  // de gestão. Exija os dois no mesmo destino, fora do feed.
  return [...root.querySelectorAll('button,[role="button"]')].some(named) &&
    [...document.querySelectorAll('nav,[role="navigation"]')].some(nav=>{
      const headings = [...nav.querySelectorAll('h1,h2,h3,[role="heading"]')];
      return headings.some(manager) && headings.some(named);
    });
}

const listReasons = {
  route: 'O Facebook saiu da tela de Páginas gerenciadas.',
  heading: 'Não reconheci a seção de Páginas gerenciadas nem uma indicação de lista vazia.',
  loading: 'As Páginas gerenciadas ainda estavam carregando.',
  cards: 'A lista não mostrou cartões de Página nem uma indicação de lista vazia.',
  menu: 'A lista não tem contador e o menu “Suas Páginas” não foi identificado.',
  conflict: 'Os dados da lista de Páginas gerenciadas não conferem com os controles de gestão.',
  partial: 'O total de Páginas não confere com os cartões carregados.',
  context: 'O navegador recarregou a tela durante a leitura das Páginas gerenciadas.'
};

async function readManaged(page, name) {
  try {
    const handle = await page.waitForFunction(managedList,{timeout:12000,polling:350},name);
    try { return await handle.jsonValue(); } finally { await handle.dispose(); }
  } catch (error) {
    if (error.name === 'TimeoutError') return page.evaluate(managedList,name,true);
    if (/execution context was destroyed|cannot find context with specified id/i.test(error.message)) return {reason:'context'};
    throw error;
  }
}

async function findManaged(page, report, name, binding, afterSubmit = false) {
  // Só a consulta é repetida. Nunca repetir a reserva ou o clique de criação.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (!await visitPage(page, listUrl, report, 'Páginas gerenciadas', 1000, pageRenderWait)) {
        throw Error('Não foi possível abrir a lista de Páginas gerenciadas.');
      }
    } catch (error) {
      if (!(error instanceof PageContentTimeout)) throw error;
      if (attempt === 2) throw Error('A lista de Páginas gerenciadas continuou sem conteúdo após duas tentativas. Confira “Suas Páginas” no Dolphin.');
      report.push('O Facebook respondeu sem exibir a lista. Vou abrir as Páginas gerenciadas mais uma vez.', 'failed_recovery');
      continue;
    }
    let list;
    try { list = await readManaged(page,name); }
    catch (error) {
      throw Error('Erro do navegador ao ler as Páginas gerenciadas. Confira a sessão no Dolphin.', {cause:error});
    }
    if (!list.reason) {
      const id = choosePage(list,binding);
      if (id || !afterSubmit || attempt === 2) return id;
      report.push('A Página enviada ainda não apareceu na lista. Vou consultar novamente sem reenviar o formulário.', 'failed_recovery');
      continue;
    }
    const reason = listReasons[list.reason];
    if (list.reason === 'route' || attempt === 2) {
      throw Error(reason + ' Confira “Suas Páginas” no Dolphin antes de retomar.');
    }
    report.push(reason + ' Vou abrir a lista mais uma vez.', 'failed_recovery');
  }
}

async function verifyManagedPage(page, report, id, name) {
  const url = pageLink(id);
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (!await visitPage(page,url,report,'Verificar acesso à Página',1000,pageRenderWait) || pageId(page.url()) !== id) {
        throw Error('Não foi possível abrir a Página vinculada com o ID esperado. Confira o link e as permissões.');
      }
      try {
        const handle = await page.waitForFunction(adminPage,{timeout:10000,polling:350},name);
        await handle.dispose();
      } catch (error) {
        if (error.name !== 'TimeoutError') throw Error('O navegador não conseguiu conferir os controles de administração da Página.', {cause:error});
        throw error;
      }
    } catch (error) {
      const empty = error instanceof PageContentTimeout;
      if (!empty && error.name !== 'TimeoutError') throw error;
      if (pageId(page.url()) !== id) throw Error('O destino mudou durante a verificação da Página.');
      if (attempt === 2) {
        if (empty) throw Error('O Facebook respondeu, mas o conteúdo da Página não apareceu. Confira o acesso no Dolphin.');
        throw Error('Nome ou controles de administração da Página não confirmados após duas tentativas. Confira o acesso no Dolphin.');
      }
      report.push('A administração da Página ainda não foi confirmada. Vou conferir o mesmo ID mais uma vez.', 'failed_recovery');
      continue;
    }
    if (pageId(page.url()) !== id) throw Error('O destino mudou durante a verificação da Página.');
    return;
  }
}

export default async function createPage(page, plan, report, authorize) {
  const name = clean(plan.page_name);
  if (!name) throw Error('Informe o nome da Página antes de retomar.');
  const binding = clean(plan.page_url);
  const legacy = legacyPageName(binding);
  if (legacy && !sameName(legacy,name)) throw Error('O nome em Página vinculada diverge do plano. Confira o nome exato e o ID antes de retomar.');
  let id = await findManaged(page,report,name,legacy ? null : binding);
  if (legacy && !id) throw Error('O nome em Página vinculada não foi encontrado nas Páginas gerenciadas. Confira o ID no Dolphin. Nenhuma criação foi solicitada.');
  // Mesmo nome não prova que a Página é deste plano. Sem vínculo do operador
  // e sem reserva de criação deste plano, ela já existia no perfil.
  if (id && !binding && plan.page_reserved !== true) {
    throw Error('Este perfil já administra uma Página chamada “' + name + '” (ID ' + id + '), que não foi criada por este plano. ' +
      'Nenhuma Página foi adotada nem criada. Para criar uma Página nova, use outro nome no plano. Para usar a existente, vincule o ID em Contas → Página vinculada.');
  }
  const repair = plan.phase === 'warm_page' && plan.repair_page === true;
  if (!id && (plan.phase === 'create_page' || repair) && plan.sessions_today === 0 && !binding) {
    if (repair) report.push('Recuperando a criação interrompida no campo de nome. O dia do plano será preservado.');
    const category = clean(plan.page_category_label || plan.page_category);
    if (!category) throw Error('Informe a categoria da Página ou vincule uma Página já existente.');
    const loaded = await visitPage(page,createUrl,report,'Formulário de criação de Página',1500,pageRenderWait);
    if (!await ensureRendering(page)) {
      report.push('A aba do Dolphin não está sendo exibida. Cliques e digitação feitos pelo documento.', 'diagnostic');
    }
    await checkCreationGate(page);
    if (!loaded) throw Error('Formulário de criação indisponível. Confira o destino no Dolphin.');
    const screen = await Promise.resolve().then(() => page.evaluate(() => document.documentElement.lang)).catch(() => '');
    const submit = await fillForm(page,name,categoryLabel(plan,screen));
    await authorize('reserve', {name});
    report.push('Envio do formulário de criação de Página solicitado.', 'attempt');
    await press(page,submit);
    await waitForSubmit(page);
    // O envio não comprova a criação. Reconsulte a lista em outra abertura,
    // inclusive quando a resposta do formulário for incerta.
    id = await findManaged(page,report,name,null,true);
  }
  if (!id) throw Error('Página não confirmada. Confira as Páginas gerenciadas no Dolphin, vincule o ID correto e retome este plano.');
  await verifyManagedPage(page,report,id,name);
  const proof = {id,name,managed:true,admin:true};
  await authorize('verify',proof);
  report.push('Página confirmada nas Páginas gerenciadas · ' + name + ' · ID ' + id, 'page_verified');
  return proof;
}
