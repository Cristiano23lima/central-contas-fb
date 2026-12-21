import { recordPublication } from '../history.mjs';
import { inspectDocument, visitPage } from '../navigation.mjs';
import { adminPage, pageId, pageLink, pageRenderWait } from './create-page.mjs';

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
  if (!/^[1-9]\d{4,19}$/.test(id) || !norm(name) || !target(location.href)) return false;
  const main = document.querySelector('main,[role="main"]');
  const banner = document.querySelector('[role="banner"]') || document.querySelector('header');
  if (!main || !banner) return false;
  const named = el => label(el) === norm(name);
  const titles = select(main,'h1,[role="heading"][aria-level="1"]');
  if (!titles.some(named)) {
    if (titles.length || !select(main,'button,[role="button"]').some(named)) return false;
    if (!select(document,'nav,[role="navigation"]').some(nav=>{
      const headings = select(nav,'h1,h2,h3,[role="heading"]');
      return headings.some(named) && headings.some(el=>/^(gerenciar página|manage page)$/.test(label(el)));
    })) return false;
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
  const dialogs = select(document,'[role="dialog"]');
  if (action === 'post' || action === 'search') {
    if (dialogs.length) return false;
    return button(main, action === 'post'
      ? /^(criar (uma )?publicação|create (a )?post|crear (una )?publicación|créer une publication|crea (un )?post)$/
      : /^(pesquisar nesta página|search this page|buscar en esta página|rechercher sur cette page|cerca in questa pagina)$/);
  }
  const dialog = one(dialogs);
  if (!dialog) return false;
  const title = select(dialog,'h1,h2,[role="heading"]').map(label);
  if (action === 'query' || action === 'results') {
    if (!title.some(s=>s.includes(norm(name)) || /^(pesquisar nesta página|search this page|buscar en esta página|rechercher sur cette page|cerca in questa pagina)$/.test(s))) return false;
    const input = one(select(dialog,'input[type="search"],input[role="searchbox"]'));
    if (action === 'query') return input;
    return !!input && norm(input.value) === norm(text) && !!select(dialog,'[role="listitem"],[role="status"]').length;
  }
  if (!title.some(s=>/^(criar (uma )?publicação|create (a )?post|crear (una )?publicación|créer une publication|crea (un )?post)$/.test(s))) return false;
  const author = one(select(dialog,'a[href]').filter(a=>norm(a.innerText) === norm(name)));
  if (!author || !target(author.href)) return false;
  const editor = one(select(dialog,'[role="textbox"][contenteditable="true"]'));
  if (!editor) return false;
  if (action === 'editor') return !norm(editor.innerText) && editor;
  if (action === 'publish' && norm(editor.innerText) === norm(text)) {
    const publish = button(dialog,/^(publicar|post|postar|publier|pubblica)$/);
    if (publish) { publish.click(); return true; }
  }
  return false;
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

async function element(page,action,proof) {
  const handle = await page.waitForFunction(pageControl,{timeout:5000},action,proof.id,proof.name,null,proof.selfId);
  const el = handle.asElement();
  if (!el) throw Error('Controle da Página não confirmado.');
  return el;
}

async function search(page, proof, term) {
  await (await element(page,'search',proof)).click();
  const field = await element(page,'query',proof);
  await field.type(term);
  await field.press('Enter');
  await page.waitForFunction(pageControl,{timeout:6500},'results',proof.id,proof.name,term,proof.selfId);
}

async function post(page,proof,text,report,authorize) {
  await (await element(page,'post',proof)).click();
  const editor = await element(page,'editor',proof);
  await editor.type(text);
  const previous = await page.evaluate(() => [...document.querySelectorAll('[role="alert"],[role="status"]')]
    .map(el => el.innerText?.trim().replace(/\s+/g,' ')));
  await authorize();
  if (!await page.evaluate(pageControl,'publish',proof.id,proof.name,text,proof.selfId)) return false;
  report.push('Clique em Publicar', 'attempt');
  await recordPublication(page,report,previous);
  return report.serialize().at(-1)?.status === 'confirmed';
}

export default async function warmPage(page,plan,report,proof,authorize) {
  if (!proof?.managed || !proof.admin || !proof.id || pageId(page.url()) !== proof.id) {
    throw Error('Página não confirmada. Nenhuma ação foi executada.');
  }
  const actor = await confirmActor(page,proof);
  const term = plan.page_category_label || plan.page_category || proof.name;
  let activity;
  try {
    await search(page,actor,term);
    activity = 'search';
    report.push('Pesquisa dentro da Página · ' + term,'confirmed');
  } catch {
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
    } catch {
      report.push('Não foi possível confirmar o editor, o autor ou a publicação. Confira a Página antes de repetir.','unverified');
    }
  }
  if (!activity) throw Error('Nenhuma pesquisa ou publicação confirmada na Página. Confira o histórico e as publicações antes de retomar.');
  return activity;
}
