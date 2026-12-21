import { inspectDocument, visitPage } from '../navigation.mjs';
import { adminPage, ensureRendering, enter, pageId, pageLink, pageRenderWait, press, write } from './create-page.mjs';

// Executada no documento. Exclua o feed, a busca global e comentários.
// Revalide a identidade da Página no editor antes de publicar.
export function pageControl(action, id, name, text, selfId) {
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
    !el.disabled && !el.closest('[aria-disabled="true"],[aria-hidden="true"],article,[role="article"],[role="feed"]');
  const one = list => list.length === 1 ? list[0] : false;
  const select = (root,selector) => [...root.querySelectorAll(selector)].filter(visible);
  const label = el => norm(el.getAttribute('aria-label') || el.innerText);
  const button = (root,rx) => one(select(root,'button,[role="button"]').filter(el => rx.test(label(el))));
  function facebook(href) {
    try {
      const url = new URL(href);
      if (url.origin === 'https://www.facebook.com' && !url.username && !url.password && !url.searchParams.has('modal')) return url;
    } catch { /* Link incompleto. */ }
  }
  function target(href) {
    const url = facebook(href);
    if (!url) return false;
    const ids = url.searchParams.getAll('id');
    return url.pathname === '/profile.php' ? ids.length === 1 && ids[0] === id
      : !ids.length && url.pathname.replace(/\/$/,'') === '/' + id;
  }
  // O editor de post da Página abre em /post/create, fora do endereço da
  // Página. Ali só valem as ações do editor, e a barra superior continua
  // obrigada a confirmar a Página como perfil ativo.
  const route = facebook(location.href);
  const composing = !!route && /^\/post\/create\/?$/.test(route.pathname) && ['editor','publish','original','dismiss'].includes(action);
  if (!/^[1-9]\d{4,19}$/.test(id) || !norm(name) || (!composing && !target(location.href))) return false;
  const main = document.querySelector('main,[role="main"]');
  const banner = document.querySelector('[role="banner"]') || document.querySelector('header');
  if (!banner || (!composing && !main)) return false;
  const named = el => label(el) === norm(name);
  if (!composing) {
    const titles = select(main,'h1,[role="heading"][aria-level="1"]');
    if (!titles.some(named)) {
      if (titles.length || !select(main,'button,[role="button"]').some(named)) return false;
      if (!select(document,'nav,[role="navigation"]').some(nav=>{
        const headings = select(nav,'h1,h2,h3,[role="heading"]');
        return headings.some(named) && headings.some(el=>/^(gerenciar página|manage page)$/.test(label(el)));
      })) return false;
    }
  }
  // A barra global identifica a conta ativa. A navegação lateral também tem
  // uma Central de Anúncios, mas ela pertence à Página que estamos visitando.
  const links = select(banner,'a[href]');
  const actors = links.filter(a => /^(seu perfil|your profile|tu perfil|votre profil|il tuo profilo)$/.test(label(a)));
  const centers = links.map(a=>facebook(a.href)).filter(u=>u && /^\/\d+\/ad_center\/?$/.test(u.pathname));
  const correctCenter = centers.length === 1 && centers[0].pathname.split('/')[1] === id && !centers[0].searchParams.has('id');
  const direct = actors.length === 1 && target(actors[0].href);
  if ((actors.length && !direct) || (centers.length && !correctCenter)) return action === 'identify' ? 'conflict' : false;
  if (!direct) {
    const account = button(banner,/^(conta, seu perfil|account, your profile|cuenta, tu perfil|compte, votre profil|account, il tuo profilo)$/);
    if (!account || !correctCenter) return false;
    // O botão e o ID da barra só autorizam consultar /me/. A consulta deve
    // resolver o mesmo ID antes de liberar qualquer controle da Página.
    if (action === 'identify') return 'self';
    if (selfId !== id) return false;
  }
  if (action === 'identify') return 'direct';
  if (action === 'actor') return true;
  const dialogs = select(document,'[role="dialog"],[role="alertdialog"]');
  const searchPage = /^(pesquisar nesta página|search this page|buscar en esta página|rechercher sur cette page|cerca in questa pagina)$/;
  if (action === 'post' || action === 'search') {
    if (dialogs.length) return false;
    if (action === 'search') {
      // Sem botão próprio, a pesquisa fica no menu “Ver mais opções de
      // configurações de perfil”, ao lado das abas da Página.
      return button(main,searchPage) || (!select(main,'button,[role="button"]').some(el=>searchPage.test(label(el))) &&
        button(main,/^(ver mais opções de configurações d[eo] perfil|see more profile settings|ver más opciones de configuración del perfil|voir plus d’options|visualizza altre opzioni)/));
    }
    // A Página pode abrir o editor por um botão “Criar publicação” ou pela
    // caixa “No que você está pensando?”, às vezes seguida do nome.
    const mind = '(, [^?]{1,80})? ?\\?';
    return button(main, RegExp('^(criar (uma )?publicação|create (a )?post|crear (una )?publicación|créer une publication|crea (un )?post|' +
      `no que você está pensando${mind}|what['’]s on your mind${mind}|¿qué estás pensando${mind}|` +
      `que voulez-vous dire${mind}|exprimez-vous${mind}|a cosa stai pensando${mind})$`));
  }
  if (action === 'searchmenu') {
    const menu = one(select(document,'[role="menu"]'));
    return !!menu && one(select(menu,'[role="menuitem"]').filter(el=>/^(pesquisar|search|buscar|rechercher|cerca)$/.test(label(el))));
  }
  const editable = root => select(root,'[role="textbox"][contenteditable="true"]').length > 0;
  if (action === 'original') {
    // Depois de Postar, o Facebook pode perguntar qual versão publicar. Só a
    // opção do texto original é aceita, numa janela sem editor.
    const modal = one(dialogs.filter(d => !editable(d)));
    const choice = modal && one(select(modal,'button,[role="button"]').filter(el => /\boriginal\b/.test(label(el)) &&
      /^(postar|publicar|post|publish|share|compartilhar|publier|pubblica)\b/.test(label(el))));
    if (!choice) return false;
    choice.click();
    return true;
  }
  if (action === 'dismiss') {
    // Avisos do Facebook, como o de adicionar um botão do WhatsApp, são só
    // fechados, nunca aceitos. Janela com editor, ainda carregando, com a
    // escolha do texto original ou do envio em andamento fica como está.
    const modal = one(dialogs.filter(d => !editable(d)));
    if (!modal) return false;
    const words = norm(modal.innerText);
    if (words.length < 15 || /\boriginal\b/.test(words) || /^(postando|publicando|posting|publishing)\b/.test(words)) return false;
    const close = button(modal,/^(agora não|not now|ahora no|pas maintenant|non ora|pular|skip|omitir)$/) ||
      button(modal,/^(fechar|close|cerrar|fermer|chiudi)$/);
    if (!close) return false;
    const heading = select(modal,'h1,h2,h3,[role="heading"]').map(el => (el.innerText || '').trim()).find(Boolean);
    close.click();
    return (heading || (modal.innerText || '').trim()).replace(/\s+/g,' ').slice(0,80);
  }
  const editors = ['editor','publish'].includes(action) ? dialogs.filter(editable) : [];
  const dialog = editors.length ? one(editors) : one(dialogs) || (composing && !dialogs.length && main);
  if (!dialog) return false;
  // O título pode estar num cabeçalho ou só no rótulo da própria janela.
  const title = [...select(dialog,'h1,h2,[role="heading"]').map(label), norm(dialog.getAttribute?.('aria-label')),
    ...(dialog.getAttribute?.('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map(ref => norm(document.getElementById(ref)?.innerText))].filter(Boolean);
  if (action === 'query' || action === 'results') {
    if (!title.some(s=>s.includes(norm(name)) || searchPage.test(s) || /^(pesquisar|search|buscar|rechercher|cerca)\b/.test(s))) return false;
    const input = one(select(dialog,'input[type="search"],input[role="searchbox"]'));
    if (action === 'query') return input;
    return !!input && norm(input.value) === norm(text) && !!select(dialog,'[role="listitem"],[role="status"]').length;
  }
  // Janela de post sem título: o editor de Página tem “Salvar como rascunho”,
  // que não existe em comentários nem em mensagens. Um título diferente bloqueia.
  const composer = /^(criar (uma )?(publicação|post)|create (a )?post|crear (una )?(publicación|post)|créer une publication|crea (un )?post)$/;
  if (title.length ? !title.some(s=>composer.test(s))
    : !button(dialog,/^(salvar como rascunho|save as draft|guardar como borrador|enregistrer comme brouillon|salva come bozza)$/)) return false;
  // O autor pode ser um link ou só o nome, inclusive repetido na prévia do
  // post. Todo link com o nome deve levar a esta Página. O perfil ativo já
  // foi confirmado pela barra superior acima.
  const authors = select(dialog,'a[href]').filter(a=>norm(a.innerText) === norm(name));
  if (authors.some(a=>!target(a.href))) return false;
  if (!authors.length && !select(dialog,'*').some(el => label(el) === norm(name) &&
    ![...(el.children || [])].some(child => label(child) === norm(name)))) return false;
  const editor = one(select(dialog,'[role="textbox"][contenteditable="true"]'));
  if (!editor) return false;
  if (action === 'editor') return !norm(editor.innerText) && editor;
  if (action === 'publish' && norm(editor.innerText) === norm(text)) {
    const publish = button(dialog,/^(publicar|post|postar|publier|pubblica)$/);
    if (publish) { publish.click(); return true; }
  }
  return false;
}

// Executada no documento. Sem before, conta os posts com o texto. Com before,
// confirma que surgiu um post novo com o texto e que o editor fechou.
export function pagePosts(text, before) {
  if (location.origin !== 'https://www.facebook.com') return before == null ? -1 : false;
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  const wanted = norm(text);
  if (!wanted) return before == null ? -1 : false;
  const count = [...document.querySelectorAll('[role="article"],article')]
    .filter(el => !el.parentElement?.closest('[role="article"],article') && norm(el.textContent).includes(wanted)).length;
  if (before == null) return count;
  const open = [...document.querySelectorAll('[role="dialog"] [role="textbox"][contenteditable="true"]')]
    .some(el => norm(el.innerText) === wanted);
  return before >= 0 && count > before && !open;
}

// Executada no documento depois de Postar. 'choice' quando o Facebook pergunta
// se publica o texto original, 'done' quando o editor com o texto fechou e
// nada indica envio em andamento. Elementos ocultos contam: o editor fica
// atrás da janela e do aviso “Postando” enquanto o post é enviado.
export function publishState(text) {
  if (location.origin !== 'https://www.facebook.com') return false;
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const label = el => norm(el.getAttribute('aria-label') || el.innerText);
  const textbox = '[role="textbox"][contenteditable="true"]';
  const modals = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(el => visible(el) && !el.querySelector(textbox));
  if (modals.some(m => [...m.querySelectorAll('button,[role="button"]')].some(el => visible(el) && /\boriginal\b/.test(label(el))))) return 'choice';
  const sending = /^(postando|publicando|posting|publishing|publicación en curso)…?\.{0,3}$/;
  const posting = [...document.querySelectorAll('span,[role="status"],[role="progressbar"]')]
    .some(el => visible(el) && sending.test(norm(el.innerText)));
  if ([...document.querySelectorAll(textbox)].some(el => norm(el.innerText) === norm(text))) {
    // Um aviso com texto, sem o envio em andamento, pode estar segurando o post.
    return !posting && modals.some(m => norm(m.innerText).length >= 15 && !/^(postando|publicando|posting|publishing)\b/.test(norm(m.innerText)))
      ? 'modal' : false;
  }
  return posting ? false : 'done';
}

// Executada no documento quando um controle não aparece. Lista só rótulos de
// botões, títulos e itens de menu fora do feed, para ajustar a rotina.
export function visibleControls(name) {
  if (location.origin !== 'https://www.facebook.com') return '';
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ');
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
    !el.closest('[aria-hidden="true"],article,[role="article"],[role="feed"]');
  const labels = (root, selector, max) => !root ? '' : [...new Set([...root.querySelectorAll(selector)].filter(visible)
    .map(el => norm(el.getAttribute('aria-label') || el.innerText).slice(0,40)).filter(Boolean))].slice(0,max).join(' | ');
  const parts = [];
  const dialogs = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(visible);
  for (const dialog of dialogs.slice(0,2)) {
    const own = [dialog.getAttribute('aria-label'), ...(dialog.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map(ref => document.getElementById(ref)?.innerText)].map(s => norm(s).slice(0,40)).filter(Boolean).join(' | ');
    const named = !name ? 0 : [...dialog.querySelectorAll('*')].filter(el => visible(el) && norm(el.innerText) === norm(name) &&
      ![...el.children].some(child => norm(child.innerText) === norm(name))).length;
    parts.push('janela: rótulo [' + own + '] títulos [' + labels(dialog,'h1,h2,h3,[role="heading"]',8) + '] botões [' + labels(dialog,'button,[role="button"]',25) +
      '] links [' + labels(dialog,'a[href]',10) + '] editores ' + dialog.querySelectorAll('[role="textbox"][contenteditable="true"]').length +
      ' · nome da Página ' + named + 'x');
  }
  for (const menu of [...document.querySelectorAll('[role="menu"]')].filter(visible).slice(0,1)) {
    parts.push('menu [' + labels(menu,'[role="menuitem"]',20) + ']');
  }
  if (!dialogs.length) parts.push('página [' + labels(document.querySelector('main,[role="main"]'),'button,[role="button"]',45) + ']');
  return parts.join(' · ').slice(0,2500);
}

const steps = {
  search: 'Botão de pesquisa da Página', searchmenu: 'Item Pesquisar do menu da Página', query: 'Campo de pesquisa da Página',
  results: 'Resultado da pesquisa', post: 'Caixa de publicação', editor: 'Editor da publicação', publish: 'Botão Publicar',
  original: 'Opção Postar original', followup: 'Conclusão da publicação'
};
const missing = step => Error('Controle da Página ausente: ' + step);

// O diagnóstico nunca interrompe nem muda o resultado da sessão.
async function describe(page, report, error, name) {
  const step = /^Controle da Página ausente: (\w+)$/.exec(error?.message || '')?.[1];
  if (!steps[step]) {
    // Qualquer outra falha também fica no histórico com o motivo real.
    const detail = String(error?.message || error || '').replace(/\s+/g,' ').trim().slice(0,240);
    if (detail) report.push('Detalhe técnico: ' + detail, 'diagnostic');
    return;
  }
  try {
    const seen = await page.evaluate(visibleControls,name);
    if (typeof seen === 'string' && seen) report.push(steps[step] + ' não apareceu. Na tela: ' + seen, 'diagnostic');
  } catch { /* Página fechada ou em navegação. */ }
}

async function confirmActor(page, {id,name}) {
  const uncertain = 'Não foi possível confirmar o perfil ativo. Confira “Seu perfil” no Dolphin e o ID da Página.';
  const different = 'O perfil ativo não corresponde à Página vinculada. Confira “Seu perfil” no Dolphin.';
  if (pageId(page.url()) !== id) throw Error(uncertain);
  try {
    const admin = await page.waitForFunction(adminPage,{timeout:6000,polling:250},name);
    await admin.dispose();
    const mode = await page.waitForFunction(pageControl,{timeout:5000,polling:250},'identify',id,name);
    let kind;
    try { kind = await mode.jsonValue(); } finally { await mode.dispose(); }
    if (kind === 'conflict') throw Error(different);
    if (kind === 'direct') return {id,name};
    if (kind !== 'self') throw Error(uncertain);

    // Destino fixo do link “Seu perfil”. Não clicar em opções de troca, nem
    // gravar o título ou a URL de um eventual perfil pessoal no histórico.
    const response = await page.goto('https://www.facebook.com/me/',{waitUntil:'domcontentloaded',timeout:15000});
    const validRoute = value => {
      const url = new URL(value);
      return url.origin === 'https://www.facebook.com' && !url.username && !url.password &&
        (/^\/me\/?$/.test(url.pathname) && !url.search || pageId(value) === id);
    };
    const resolved = pageId(page.url());
    if (resolved && resolved !== id) throw Error(different);
    if (response?.status() !== 200 || !validRoute(response.url()) || !validRoute(page.url()) ||
        response.request().redirectChain().some(req=>!validRoute(req.url()))) throw Error(uncertain);
    const ready = await page.waitForFunction(pageControl,{timeout:7000,polling:250},'actor',id,name,null,id);
    await ready.dispose();
    const doc = await page.evaluate(inspectDocument);
    if (!doc.ready || doc.restricted || pageId(doc.url) !== id || pageId(page.url()) !== id ||
        !await page.evaluate(adminPage,name)) throw Error(uncertain);
    return {id,name,selfId:id};
  } catch (error) {
    if (error.message === different) throw error;
    throw Error(uncertain,{cause:error});
  }
}

async function element(page,action,proof,timeout=5000) {
  let handle;
  try {
    handle = await page.waitForFunction(pageControl,{timeout},action,proof.id,proof.name,null,proof.selfId);
  } catch (cause) {
    throw Object.assign(missing(action),{cause});
  }
  const el = handle.asElement();
  if (!el) throw missing(action);
  return el;
}

async function search(page, proof, term, report) {
  await press(page,await control(page,'search',proof,report));
  let field;
  try {
    field = await element(page,'query',proof);
  } catch {
    // O botão era o menu da Página. A pesquisa é um item dele.
    await press(page,await element(page,'searchmenu',proof));
    field = await element(page,'query',proof);
  }
  await write(page,field,term);
  await enter(page,field);
  try {
    await page.waitForFunction(pageControl,{timeout:6500},'results',proof.id,proof.name,term,proof.selfId);
  } catch (cause) {
    throw Object.assign(missing('results'),{cause});
  }
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Fecha avisos que cobrem a Página, como o do botão do WhatsApp.
async function dismissNotices(page,proof,report) {
  let closed = 0;
  for (let n = 0; n < 3; n++) {
    const notice = await page.evaluate(pageControl,'dismiss',proof.id,proof.name,null,proof.selfId).catch(() => false);
    if (typeof notice !== 'string' || !notice) break;
    report.push('Aviso fechado: ' + notice, 'dismissed');
    closed++;
    await pause(1000);
  }
  return closed;
}

// O controle pode estar atrás de um aviso que surgiu depois de carregar.
async function control(page,action,proof,report) {
  try {
    return await element(page,action,proof);
  } catch (error) {
    if (!await dismissNotices(page,proof,report)) throw error;
    return element(page,action,proof);
  }
}

async function publishState$(page,text,timeout) {
  try {
    const handle = await page.waitForFunction(publishState,{timeout,polling:250},text);
    try { return await handle.jsonValue(); } finally { await handle.dispose(); }
  } catch {
    return null;
  }
}

// Espera o resultado de Postar. Nunca sai da tela antes do fim do envio.
// Um aviso que segura o post é fechado, no máximo três vezes.
async function publishing(page,proof,text,report,timeout) {
  const end = Date.now() + timeout;
  let closed = 0;
  for (;;) {
    const left = end - Date.now();
    if (left <= 0) return null;
    const state = await publishState$(page,text,left);
    if (state !== 'modal') return state;
    // A janela pode ainda estar montando. Confira de novo antes de fechar.
    await pause(1500);
    if (await publishState$(page,text,1000) !== 'modal') continue;
    if (closed >= 3 || !await dismissNotices(page,proof,report)) return 'modal';
    closed++;
  }
}

async function post(page,proof,text,report,authorize) {
  // Contar antes de abrir o editor, que pode sair do endereço da Página.
  const before = await page.evaluate(pagePosts,text,null);
  await press(page,await control(page,'post',proof,report));
  const editor = await element(page,'editor',proof,15000);
  await write(page,editor,text);
  await authorize();
  if (!await page.evaluate(pageControl,'publish',proof.id,proof.name,text,proof.selfId)) throw missing('publish');
  report.push('Clique em Publicar', 'attempt');
  // A pergunta sobre o texto original aparece só na primeira publicação.
  let state = await publishing(page,proof,text,report,20000);
  if (state === 'choice') {
    if (!await page.evaluate(pageControl,'original',proof.id,proof.name,text,proof.selfId)) throw missing('original');
    report.push('Clique em Postar original', 'attempt');
    state = await publishing(page,proof,text,report,45000);
  }
  if (state !== 'done') throw missing('followup');
  // A confirmação é o post novo com o texto na própria Página. Um post antigo
  // com o mesmo texto já estava na contagem anterior.
  if (typeof before !== 'number' || before < 0) return false;
  if (!await visitPage(page,pageLink(proof.id),report,'Conferir publicação na Página',1000,pageRenderWait)) return false;
  try {
    await (await page.waitForFunction(pagePosts,{timeout:15000,polling:500},text,before)).dispose();
  } catch {
    return false;
  }
  report.push('Publicação encontrada na Página', 'confirmed');
  return true;
}

export default async function warmPage(page,plan,report,proof,authorize) {
  if (!proof?.managed || !proof.admin || !proof.id || pageId(page.url()) !== proof.id) {
    throw Error('Página não confirmada. Nenhuma ação foi executada.');
  }
  const actor = await confirmActor(page,proof);
  if (!await ensureRendering(page)) {
    report.push('A aba do Dolphin não está sendo exibida. Cliques e digitação feitos pelo documento.', 'diagnostic');
  }
  const term = plan.page_category_label || plan.page_category || proof.name;
  let activity;
  try {
    await search(page,actor,term,report);
    activity = 'search';
    report.push('Pesquisa dentro da Página · ' + term,'confirmed');
  } catch (error) {
    await describe(page,report,error,proof.name);
    report.push('Pesquisa interna não confirmada. Etapa ignorada.','failed_recovery');
  }
  // Voltar ao destino verificado antes de abrir o editor. Nunca publicar
  // nos resultados da busca ou em uma caixa de texto genérica.
  const posts = plan.page_posts;
  if (posts?.length) {
    if (!await visitPage(page,pageLink(proof.id),report,'Conferir Página antes da publicação',1000,pageRenderWait)) {
      throw Error('A Página ou o perfil ativo mudou. Publicação bloqueada.');
    }
    const author = await confirmActor(page,proof);
    const text = posts[Math.floor(Math.random()*posts.length)];
    try {
      if (await post(page,author,text,report,()=>authorize('publish',proof))) activity = 'publication';
      else report.push('Publicação sem confirmação. Confira a Página antes de repetir.', 'unverified');
    } catch (error) {
      await describe(page,report,error,proof.name);
      report.push('Não foi possível confirmar o editor, o autor ou a publicação. Confira a Página antes de repetir.','unverified');
    }
  }
  if (!activity) throw Error('Nenhuma pesquisa ou publicação confirmada na Página. Confira o histórico e as publicações antes de retomar.');
  return activity;
}
