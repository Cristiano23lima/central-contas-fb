import { goTo, inspectDocument, visitPage } from '../navigation.mjs';
import { adminPage, ensureRendering, enter, pageId, pageLink, pageRenderWait, press, write } from './create-page.mjs';

// Executada no documento. Exclua o feed, a busca global e comentários.
// Revalide a identidade da Página no editor antes de publicar.
export function pageControl(action, id, name, text, selfId) {
  // “?ação” explica a recusa em vez de agir, para o diagnóstico. Nunca clica.
  const explain = typeof action === 'string' && action.startsWith('?');
  if (explain) action = action.slice(1);
  const no = why => explain ? why : false;
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  // Desenhado na tela. Com uma janela aberta, o Facebook marca o resto da
  // tela com aria-hidden: a barra superior e o título da Página continuam
  // valendo como prova, mas só controles fora do aria-hidden recebem cliques.
  const shown = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
    !el.disabled && !el.closest('[aria-disabled="true"],article,[role="article"],[role="feed"]');
  const visible = el => shown(el) && !el.closest('[aria-hidden="true"]');
  const one = list => list.length === 1 ? list[0] : false;
  const select = (root,selector) => [...root.querySelectorAll(selector)].filter(visible);
  const proof = (root,selector) => [...root.querySelectorAll(selector)].filter(shown);
  const label = el => norm(el.getAttribute('aria-label') || el.innerText);
  const button = (root,rx) => one(select(root,'button,[role="button"]').filter(el => rx.test(label(el))));
  // O título pode estar num cabeçalho ou só no rótulo da própria janela.
  const titles = root => [...select(root,'h1,h2,[role="heading"]').map(label), norm(root.getAttribute?.('aria-label')),
    ...(root.getAttribute?.('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map(ref => norm(document.getElementById(ref)?.innerText))].filter(Boolean);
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
  const composing = !!route && /^\/post\/create\/?$/.test(route.pathname) && ['editor','next','publish','original','dismiss','notice'].includes(action);
  // A pesquisa interna abre /profile/<id>/search/?q=<termo>, com o ID da
  // Página no endereço (conferido no Dolphin em 20/12/2026). Ali só vale
  // conferir os resultados.
  const searching = !!route && action === 'results' && route.pathname.replace(/\/$/,'') === '/profile/' + id + '/search';
  if (!/^[1-9]\d{4,19}$/.test(id) || !norm(name)) return no('dados da Página inválidos');
  if (!composing && !searching && !target(location.href)) return no('endereço ' + (route ? route.pathname : 'fora do Facebook'));
  const main = document.querySelector('main,[role="main"]');
  const banner = document.querySelector('[role="banner"]') || document.querySelector('header');
  if (!banner) return no('barra superior ausente');
  if (!composing && !main) return no('área principal ausente');
  const named = el => label(el) === norm(name);
  if (!composing && !searching) {
    const titles = proof(main,'h1,[role="heading"][aria-level="1"]');
    if (!titles.some(named)) {
      if (titles.length || !proof(main,'button,[role="button"]').some(named)) return no('título da Página ausente');
      if (!proof(document,'nav,[role="navigation"]').some(nav=>{
        const headings = proof(nav,'h1,h2,h3,[role="heading"]');
        return headings.some(named) && headings.some(el=>/^(gerenciar página|manage page)$/.test(label(el)));
      })) return no('título da Página ausente');
    }
  }
  // A barra global identifica a conta ativa. A navegação lateral também tem
  // uma Central de Anúncios, mas ela pertence à Página que estamos visitando.
  const links = proof(banner,'a[href]');
  const actors = links.filter(a => /^(seu perfil|your profile|tu perfil|votre profil|il tuo profilo)$/.test(label(a)));
  const centers = links.map(a=>facebook(a.href)).filter(u=>u && /^\/\d+\/ad_center\/?$/.test(u.pathname));
  const correctCenter = centers.length === 1 && centers[0].pathname.split('/')[1] === id && !centers[0].searchParams.has('id');
  const direct = actors.length === 1 && target(actors[0].href);
  if (action === 'switch') {
    // Quem acabou de criar a Página continua agindo como a pessoa. A Página
    // mostra então “Troque para a Página de <nome>…” com um botão, na área
    // principal e no menu lateral (visto no AdsPower, FB-007, 22/12/2026).
    if (direct || correctCenter) return explain ? 'Página já ativa' : true;
    const offer = /^(trocar|alternar|mudar)( agora)?$|^switch( now)?$|^cambiar( ahora)?$|^changer( maintenant)?$|^passa( ora)?$/;
    const cites = el => {
      let card = el.parentElement;
      while (card && norm(card.innerText) === norm(el.innerText)) card = card.parentElement;
      const text = norm(card?.innerText);
      return text.length < 300 && text.includes(norm(name));
    };
    const found = [main,...select(document,'nav,[role="navigation"]')]
      .map(root => one(select(root,'button,[role="button"]').filter(el => offer.test(label(el)) && cites(el)))).find(Boolean);
    return found ? (explain ? 'ok' : found) : no('botão de troca para a Página ausente');
  }
  if ((actors.length && !direct) || (centers.length && !correctCenter)) return action === 'identify' ? 'conflict' : no('perfil ativo é outro');
  if (!direct) {
    const account = one(proof(banner,'button,[role="button"]').filter(el =>
      /^(conta, seu perfil|account, your profile|cuenta, tu perfil|compte, votre profil|account, il tuo profilo)$/.test(label(el))));
    if (!account || !correctCenter) return no('perfil ativo não confirmado');
    // O botão e o ID da barra só autorizam consultar /me/. A consulta deve
    // resolver o mesmo ID antes de liberar qualquer controle da Página.
    if (action === 'identify') return 'self';
    if (selfId !== id) return no('perfil ativo não confirmado por /me/');
  }
  if (action === 'identify') return 'direct';
  if (action === 'actor') return true;
  if (searching) {
    // Sem resultados também conta: a pesquisa foi feita na Página certa.
    const terms = route.searchParams.getAll('q');
    if (terms.length !== 1 || norm(terms[0]) !== norm(text)) return no('pesquisa com outro termo');
    const done = proof(document,'h1,h2,h3,[role="heading"]').some(el =>
      /^(resultados da pesquisa|search results|resultados de (la )?búsqueda|résultats de (la )?recherche|risultati della ricerca)$/.test(label(el)));
    return explain ? (done ? 'ok' : 'título dos resultados ausente') : done;
  }
  const dialogs = select(document,'[role="dialog"],[role="alertdialog"]');
  const searchPage = /^(pesquisar nesta página|search this page|buscar en esta página|rechercher sur cette page|cerca in questa pagina)$/;
  if (action === 'post' || action === 'search') {
    if (dialogs.length) return no('janela aberta');
    let found;
    if (action === 'search') {
      // Sem botão próprio, a pesquisa fica no menu “Ver mais opções de
      // configurações de perfil”, ao lado das abas da Página.
      found = button(main,searchPage) || (!select(main,'button,[role="button"]').some(el=>searchPage.test(label(el))) &&
        button(main,/^(ver mais opções de configurações d[eo] perfil|see more profile settings|ver más opciones de configuración del perfil|voir plus d’options|visualizza altre opzioni)/));
    } else {
      // A Página pode abrir o editor por um botão “Criar publicação” ou pela
      // caixa “No que você está pensando?”, às vezes seguida do nome.
      const mind = '(, [^?]{1,80})? ?\\?';
      found = button(main, RegExp('^(criar (uma )?publicação|create (a )?post|crear (una )?publicación|créer une publication|crea (un )?post|' +
        `no que você está pensando${mind}|what['’]s on your mind${mind}|¿qué estás pensando${mind}|` +
        `que voulez-vous dire${mind}|exprimez-vous${mind}|a cosa stai pensando${mind})$`));
    }
    return explain ? (found ? 'ok' : action === 'post' ? 'caixa de publicação ausente ou repetida' : 'pesquisa ausente') : found;
  }
  if (action === 'searchmenu') {
    const menu = one(select(document,'[role="menu"]'));
    const item = menu && one(select(menu,'[role="menuitem"]').filter(el =>
      /^(pesquisar|search|buscar|rechercher|cerca)$/.test(label(el)) || searchPage.test(label(el))));
    return explain ? (item ? 'ok' : menu ? 'item Pesquisar ausente' : 'menu ausente') : item;
  }
  const editable = root => select(root,'[role="textbox"][contenteditable="true"]').length > 0;
  // As janelas do próprio editor não são avisos, mesmo sem o campo de texto:
  // carregando, ele só tem o título e “Fechar” (FB-008, 22/12/2026).
  const composer = /^(criar (uma )?(publicação|post)|create (a )?post|crear (una )?(publicación|post)|créer une publication|crea (un )?post)$/;
  const finishing = /^(configurações do post|post settings|configuración de la publicación|paramètres de la publication|impostazioni del post)$/;
  const notices = dialogs.filter(d => !editable(d) && !titles(d).some(s => composer.test(s) || finishing.test(s)));
  if (action === 'original') {
    // Depois de Postar, o Facebook pode perguntar qual versão publicar. Só a
    // opção do texto original é aceita, numa janela sem editor.
    const modal = one(notices);
    const choice = modal && one(select(modal,'button,[role="button"]').filter(el => /\boriginal\b/.test(label(el)) &&
      /^(postar|publicar|post|publish|share|compartilhar|publier|pubblica)\b/.test(label(el))));
    if (!choice) return no('opção Postar original ausente');
    if (explain) return 'ok';
    choice.click();
    return true;
  }
  if (action === 'dismiss' || action === 'notice') {
    // Avisos do Facebook, como o de adicionar um botão do WhatsApp, são só
    // fechados, nunca aceitos. Janela com editor, ainda carregando, com a
    // escolha do texto original ou do envio em andamento fica como está.
    const modal = one(notices);
    if (!modal) return no('aviso ausente');
    const words = norm(modal.innerText);
    if (words.length < 15 || /\boriginal\b/.test(words) || /^(postando|publicando|posting|publishing)\b/.test(words)) return no('janela que não é aviso');
    // A primeira troca para uma Página nova abre uma janela de boas-vindas sem
    // botão de fechar. “Usar Página” a encerra com as opções como estão.
    const welcome = /^(bem-vind[oa](\(a\))? à sua nova página|welcome to your new page)!?$/;
    const close = button(modal,/^(agora não|not now|ahora no|pas maintenant|non ora|pular|skip|omitir)$/) ||
      button(modal,/^(fechar|close|cerrar|fermer|chiudi)$/) ||
      (titles(modal).some(s => welcome.test(s)) && button(modal,/^(usar página|use page)$/));
    if (!close) return no('aviso sem botão de fechar');
    if (explain) return 'ok';
    const heading = select(modal,'h1,h2,h3,[role="heading"]').map(el => (el.innerText || '').trim()).find(Boolean);
    if (action === 'dismiss') close.click();
    return (heading || (modal.innerText || '').trim()).replace(/\s+/g,' ').slice(0,80);
  }
  // Em algumas Páginas o editor tem duas telas: “Avançar” leva a
  // “Configurações do post”, com a prévia do texto e o “Postar”. Ali o editor
  // fica vazio e fora da tela, e a prova do texto é a prévia (visto no
  // AdsPower, FB-008, 22/12/2026).
  const send = root => {
    const publish = button(root,/^(publicar|post|postar|publier|pubblica)$/);
    if (!publish) return no('botão Postar ausente ou repetido');
    if (explain) return 'ok';
    if (action === 'publish') publish.click();
    return true;
  };
  const settings = ['next','publish'].includes(action) && one(dialogs.filter(d => !d.parentElement?.closest('[role="dialog"]') &&
    titles(d).some(s => finishing.test(s))));
  if (settings) {
    if (!select(settings,'*').some(el => norm(el.innerText) === norm(text))) return no('prévia diferente do texto do aquecimento');
    // “Turbinar post” vira anúncio pago. Só publica com tudo desligado.
    if ([...settings.querySelectorAll('[role="switch"],input[type="checkbox"]')].some(el => el.checked || el.getAttribute('aria-checked') === 'true')) {
      return no('opção ligada nas configurações do post');
    }
    return send(settings);
  }
  const editors = ['editor','next','publish'].includes(action) ? dialogs.filter(editable) : [];
  const dialog = editors.length ? one(editors) : one(dialogs) || (composing && !dialogs.length && main);
  if (!dialog) return no(editors.length > 1 ? 'mais de uma janela com editor' : dialogs.length > 1 ? 'mais de uma janela' : 'janela ausente');
  const title = titles(dialog);
  if (action === 'query' || action === 'results') {
    if (!title.some(s=>s.includes(norm(name)) || searchPage.test(s) || /^(pesquisar|search|buscar|rechercher|cerca)\b/.test(s))) {
      return no('janela de pesquisa não reconhecida');
    }
    const input = one(select(dialog,'input[type="search"],input[role="searchbox"]'));
    if (action === 'query') return explain ? (input ? 'ok' : 'campo de pesquisa ausente') : input;
    const ready = !!input && norm(input.value) === norm(text) && !!select(dialog,'[role="listitem"],[role="status"]').length;
    return explain ? (ready ? 'ok' : 'resultados ausentes') : ready;
  }
  // Janela de post sem título: o editor de Página tem “Salvar como rascunho”,
  // que não existe em comentários nem em mensagens. Um título diferente bloqueia.
  // Com o editor vazio, o Facebook desativa esse botão (editor em página
  // inteira na VPS, sessão 66): ele só prova, nunca é clicado, e vale desativado.
  const draft = /^(salvar como rascunho|save as draft|guardar como borrador|enregistrer comme brouillon|salva come bozza)$/;
  const drawn = [...dialog.querySelectorAll('button,[role="button"]')].filter(el => el.getClientRects().length &&
    el.checkVisibility({visibilityProperty:true,opacityProperty:true}) && !el.closest('[aria-hidden="true"],article,[role="article"],[role="feed"]'));
  if (title.length ? !title.some(s=>composer.test(s)) : !drawn.some(el => draft.test(label(el)))) {
    return no(title.length ? 'título da janela: ' + title.join(' | ').slice(0,60) : 'janela sem título e sem Salvar como rascunho');
  }
  // O autor pode ser um link ou só o nome, inclusive repetido na prévia do
  // post. Todo link com o nome deve levar a esta Página. O perfil ativo já
  // foi confirmado pela barra superior acima.
  const authors = select(dialog,'a[href]').filter(a=>norm(a.innerText) === norm(name));
  if (authors.some(a=>!target(a.href))) return no('autor com outro ID');
  const editor = one(select(dialog,'[role="textbox"][contenteditable="true"]'));
  if (!editor) return no('editor ausente ou repetido');
  // No editor em página inteira, o nome só aparece no próprio editor, na
  // saudação “No que você está pensando, <Página>?” (rótulo e aria-placeholder),
  // que o Facebook monta com o perfil ativo (visto no Dolphin, 21/12/2026).
  const greeting = ['aria-label','aria-placeholder'].some(key => {
    const parts = /^(.+), (.+?) ?\?$/.exec(norm(editor.getAttribute?.(key)));
    return !!parts && parts[2] === norm(name) &&
      /^(no que você está pensando|what['’]s on your mind|¿qué estás pensando|que voulez-vous dire|exprimez-vous|a cosa stai pensando)$/.test(parts[1]);
  });
  if (!authors.length && !greeting && !select(dialog,'*').some(el => label(el) === norm(name) &&
    ![...(el.children || [])].some(child => label(child) === norm(name)))) return no('nome da Página ausente na janela');
  // Um rascunho anterior é substituído pelo texto do aquecimento.
  if (action === 'editor') return explain ? 'ok' : editor;
  if (!['next','publish'].includes(action)) return no('ação desconhecida');
  if (norm(editor.innerText) !== norm(text)) return no('texto do editor diferente do texto do aquecimento');
  // 'next' devolve o Avançar, ou true quando o Postar já está na tela.
  const next = action === 'next' && button(dialog,/^(avançar|next|siguiente|suivant|avanti)$/);
  return next ? (explain ? 'ok' : next) : send(dialog);
}

// Executada no documento. O menu da conta fica na barra superior, igual em
// todas as telas do Facebook. Só lê ou devolve um controle. Nunca clica.
export function accountControl(action, name) {
  if (location.origin !== 'https://www.facebook.com') return false;
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
    !el.closest('[aria-hidden="true"]');
  const select = (root,selector) => [...root.querySelectorAll(selector)].filter(visible);
  const one = list => list.length === 1 ? list[0] : false;
  const label = el => norm(el.getAttribute('aria-label') || el.innerText);
  const path = a => { try { return new URL(a.href).pathname; } catch { return ''; } };
  const banner = document.querySelector('[role="banner"]') || document.querySelector('header');
  if (!banner) return false;
  // A barra da pessoa tem Amigos, Marketplace e Grupos. A de uma Página tem a
  // Central de Anúncios dela (vistas no AdsPower, FB-007, 22/12/2026).
  const paths = select(banner,'a[href]').map(path);
  const person = paths.some(p => /^\/(friends|marketplace|groups)\/?$/.test(p)) && !paths.some(p => /^\/\d+\/ad_center\/?$/.test(p));
  if (action === 'person') return person;
  if (action === 'button') return one(select(banner,'button,[role="button"]').filter(el =>
    /^(conta, seu perfil|account, your profile|cuenta, tu perfil|compte, votre profil|account, il tuo profilo)$/.test(label(el))));
  const menu = one(select(document,'[role="dialog"]').filter(el =>
    /^(seu perfil|your profile|tu perfil|votre profil|il tuo profilo)$/.test(norm(el.getAttribute('aria-label')))));
  if (!menu) return false;
  if (action === 'menu') return true;
  if (action === 'name') {
    const own = person && one(select(menu,'a[href]').filter(a => /^\/me\/?$/.test(path(a))));
    return own ? own.innerText.normalize('NFC').trim().replace(/\s+/g,' ') : false;
  }
  // O menu lista a pessoa e as outras Páginas dela. Só serve o nome exato.
  if (action === 'choose' && norm(name)) return one(select(menu,'button,[role="button"]').filter(el =>
    ['trocar para ','alternar para ','mudar para ','switch to ','cambiar a ','passer à ','passa a '].some(verb => label(el) === verb + norm(name))));
  return false;
}

// Executada no documento. Sem before, conta os posts com o texto. Com before,
// confirma que surgiu um post novo com o texto e que o editor fechou. Cada
// post mostra a mensagem num bloco cujo texto é exatamente o publicado; o
// Facebook nem sempre marca os posts com role="article".
export function pagePosts(text, before) {
  if (location.origin !== 'https://www.facebook.com') return before == null ? -1 : false;
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  const wanted = norm(text);
  if (!wanted) return before == null ? -1 : false;
  const outside = el => !el.closest('[contenteditable="true"],[role="dialog"],[role="alertdialog"]');
  const blocks = new Set();
  const walker = document.createTreeWalker(document.body, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const piece = norm(node.nodeValue);
    if (piece.length < Math.min(20, wanted.length) || !wanted.includes(piece)) continue;
    let el = node.parentElement;
    while (el && norm(el.textContent).length < wanted.length) el = el.parentElement;
    if (!el || norm(el.textContent) !== wanted || !outside(el)) continue;
    while (el.parentElement && norm(el.parentElement.textContent) === wanted) el = el.parentElement;
    blocks.add(el);
  }
  const count = blocks.size;
  if (before == null) return count;
  const open = [...document.querySelectorAll('[role="dialog"] [role="textbox"][contenteditable="true"]')]
    .some(el => norm(el.innerText) === wanted);
  return before >= 0 && count > before && !open;
}

// Executada no documento depois de Postar. 'choice' quando o Facebook pergunta
// se publica o texto original, 'done' quando o editor com o texto fechou e
// nada indica envio em andamento. Elementos ocultos contam: o editor fica
// atrás da janela e do aviso “Postando” enquanto o post é enviado.
// Um aviso na frente, como “Facilite o contato com você” (botão do WhatsApp),
// segura o envio: o “Postando” fica atrás dele, sob aria-hidden, até o aviso
// ser respondido (visto no Dolphin, FB-001, 20/12/2026). Aí o estado é 'modal'.
export function publishState(text) {
  if (location.origin !== 'https://www.facebook.com') return false;
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const front = el => !el.closest('[aria-hidden="true"]');
  const label = el => norm(el.getAttribute('aria-label') || el.innerText);
  const textbox = '[role="textbox"][contenteditable="true"]';
  const windows = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(visible);
  // Na segunda tela do editor o campo já está vazio: só a janela “Criar post”
  // mostra que ele continua aberto. O que está dentro dela não é aviso.
  const composers = windows.filter(el => /^(criar (uma )?(publicação|post)|create (a )?post|crear (una )?(publicación|post)|créer une publication|crea (un )?post)$/
    .test(norm(el.getAttribute('aria-label'))));
  const modals = windows.filter(el => !el.querySelector(textbox) && !composers.some(c => c === el || c.contains(el)));
  if (modals.some(m => [...m.querySelectorAll('button,[role="button"]')].some(el => visible(el) && /\boriginal\b/.test(label(el))))) return 'choice';
  const sending = /^(postando|publicando|posting|publishing|publicación en curso)…?\.{0,3}$/;
  const indicators = [...document.querySelectorAll('span,[role="status"],[role="progressbar"]')]
    .filter(el => visible(el) && sending.test(norm(el.innerText)));
  const notice = modals.some(m => front(m) && norm(m.innerText).length >= 15 && !/^(postando|publicando|posting|publishing)\b/.test(norm(m.innerText)));
  const held = notice && !indicators.some(front);
  const editing = composers.length || [...document.querySelectorAll(textbox)].some(el => norm(el.innerText) === norm(text));
  return editing || indicators.length ? (held ? 'modal' : false) : 'done';
}

// Executada no documento quando um controle não aparece. Lista só rótulos de
// botões, títulos e itens de menu fora do feed, para ajustar a rotina.
export function visibleControls(name) {
  if (location.origin !== 'https://www.facebook.com') return '';
  const norm = s => (s || '').normalize('NFC').trim().replace(/\s+/g,' ');
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
    !el.closest('[aria-hidden="true"],article,[role="article"],[role="feed"]');
  const off = el => el.disabled || !!el.closest('[aria-disabled="true"]');
  const labels = (root, selector, max) => !root ? '' : [...new Set([...root.querySelectorAll(selector)].filter(visible)
    .map(el => { const text = norm(el.getAttribute('aria-label') || el.innerText).slice(0,40); return text && off(el) ? text + ' (desativado)' : text; })
    .filter(Boolean))].slice(0,max).join(' | ');
  const named = root => !name || !root ? 0 : [...root.querySelectorAll('*')].filter(el => visible(el) && norm(el.innerText) === norm(name) &&
    ![...el.children].some(child => norm(child.innerText) === norm(name))).length;
  const parts = [];
  const dialogs = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(visible);
  for (const dialog of dialogs.slice(0,2)) {
    const own = [dialog.getAttribute('aria-label'), ...(dialog.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map(ref => document.getElementById(ref)?.innerText)].map(s => norm(s).slice(0,40)).filter(Boolean).join(' | ');
    parts.push('janela: rótulo [' + own + '] títulos [' + labels(dialog,'h1,h2,h3,[role="heading"]',8) + '] botões [' + labels(dialog,'button,[role="button"]',25) +
      '] links [' + labels(dialog,'a[href]',10) + '] editores ' + dialog.querySelectorAll('[role="textbox"][contenteditable="true"]').length +
      ' · nome da Página ' + named(dialog) + 'x');
  }
  for (const menu of [...document.querySelectorAll('[role="menu"]')].filter(visible).slice(0,1)) {
    parts.push('menu [' + labels(menu,'[role="menuitem"]',20) + ']');
  }
  if (!dialogs.length) {
    const main = document.querySelector('main,[role="main"]');
    // Editor em página inteira: sem janela, tudo fica na área principal.
    const page = /^\/post\/create\/?$/.test(location.pathname) && main ? ' títulos [' + labels(main,'h1,h2,h3,[role="heading"]',8) + '] editores ' +
      main.querySelectorAll('[role="textbox"][contenteditable="true"]').length + ' · nome da Página ' + named(main) + 'x' : '';
    parts.push('página [' + labels(main,'button,[role="button"]',45) + ']' + page);
  }
  parts.unshift('endereço ' + location.pathname);
  return parts.join(' · ').slice(0,2500);
}

const steps = {
  switch: 'Botão de troca para a Página', search: 'Botão de pesquisa da Página', searchmenu: 'Item Pesquisar do menu da Página', query: 'Campo de pesquisa da Página',
  results: 'Resultado da pesquisa', post: 'Caixa de publicação', editor: 'Editor da publicação',
  next: 'Botão Postar ou Avançar', publish: 'Botão Publicar',
  original: 'Opção Postar original', followup: 'Conclusão da publicação'
};
const missing = step => Error('Controle da Página ausente: ' + step);

// O diagnóstico nunca interrompe nem muda o resultado da sessão.
async function describe(page, report, error, proof, text = null) {
  const step = /^Controle da Página ausente: (\w+)$/.exec(error?.message || '')?.[1];
  if (!steps[step]) {
    // Qualquer outra falha também fica no histórico com o motivo real.
    const detail = String(error?.message || error || '').replace(/\s+/g,' ').trim().slice(0,240);
    if (detail) report.push('Detalhe técnico: ' + detail, 'diagnostic');
    return;
  }
  // A própria conferência diz por que recusou, sem clicar em nada.
  const why = step === 'followup' ? '' : await Promise.resolve()
    .then(() => page.evaluate(pageControl,'?' + step,proof.id,proof.name,text,proof.selfId)).catch(() => '');
  const seen = await Promise.resolve().then(() => page.evaluate(visibleControls,proof.name)).catch(() => '');
  const reason = typeof why === 'string' && why && why !== 'ok' ? ' (motivo: ' + why + ')' : '';
  const screen = typeof seen === 'string' && seen ? '. Na tela: ' + seen : '';
  if (reason || screen) report.push(steps[step] + ' não apareceu' + reason + screen, 'diagnostic');
}

// Sem isto, a falha da FB-007 e da FB-008 (22/12/2026) não dizia o que havia
// na tela. Fora da Página nada é anotado: poderia ser o perfil pessoal.
async function describeActor(page, {id,name}, report) {
  if (pageId(page.url()) !== id) return;
  const why = await Promise.resolve().then(() => page.evaluate(pageControl,'?identify',id,name)).catch(() => '');
  const seen = await Promise.resolve().then(() => page.evaluate(visibleControls,name)).catch(() => '');
  const reason = typeof why === 'string' && why ? ' (motivo: ' + why + ')' : '';
  const screen = typeof seen === 'string' && seen ? '. Na tela: ' + seen : '';
  if (reason || screen) report.push('Página não confirmada como perfil ativo' + reason + screen, 'diagnostic');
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
    const response = await goTo(page,'https://www.facebook.com/me/',{waitUntil:'domcontentloaded',timeout:15000});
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
    // Sem polling, a espera depende de quadros e nunca termina com a aba sem desenho.
    handle = await page.waitForFunction(pageControl,{timeout,polling:250},action,proof.id,proof.name,null,proof.selfId);
  } catch (cause) {
    throw Object.assign(missing(action),{cause});
  }
  const el = handle.asElement();
  if (!el) throw missing(action);
  return el;
}

// Logo depois de abrir, a Página ainda ignora cliques, e o pedido de
// notificações surge segundos depois e fecha o menu que estava aberto (vistos
// no AdsPower, FB-007, 22/12/2026). Espere a tela assentar e, se falhar,
// recomece uma vez. Um aviso preso some ao reabrir a Página.
async function search(page, proof, term, report) {
  await pause(3000);
  try {
    await searchOnce(page,proof,term,report);
  } catch (error) {
    await dismissNotices(page,proof,report);
    if (await notice(page,proof) &&
        !await visitPage(page,pageLink(proof.id),report,'Reabrir a Página para sair do aviso',1000,pageRenderWait)) throw error;
    await searchOnce(page,proof,term,report);
  }
}

async function searchOnce(page, proof, term, report) {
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
    await page.waitForFunction(pageControl,{timeout:6500,polling:250},'results',proof.id,proof.name,term,proof.selfId);
  } catch (cause) {
    throw Object.assign(missing('results'),{cause});
  }
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

const notice = (page,proof,action = 'notice') =>
  page.evaluate(pageControl,action,proof.id,proof.name,null,proof.selfId).catch(() => false);

// Fecha avisos que cobrem a Página, como o do botão do WhatsApp. Só conta o
// que saiu da tela: as boas-vindas da FB-008 continuaram abertas depois do
// clique, com a janela do navegador coberta (22/12/2026).
async function dismissNotices(page,proof,report) {
  let closed = 0;
  for (let n = 0; n < 3; n++) {
    const name = await notice(page,proof,'dismiss');
    if (typeof name !== 'string' || !name) break;
    await pause(1000);
    for (let wait = 0; wait < 6 && await notice(page,proof) === name; wait++) await pause(500);
    if (await notice(page,proof) === name) {
      report.push('Aviso que não fechou com o clique: ' + name, 'diagnostic');
      break;
    }
    report.push('Aviso fechado: ' + name, 'dismissed');
    closed++;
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

// A troca recarrega a tela, e uma leitura nesse instante falha. Tente de novo.
async function becomes(page, tries, fn, ...args) {
  for (let n = 0; n < tries; n++) {
    await pause(500);
    const value = await Promise.resolve().then(() => page.evaluate(fn,...args)).catch(() => false);
    if (value && value !== 'conflict') return true;
  }
  return false;
}

// Um clique abre o menu da conta e outro, no mesmo botão, fecha.
async function toggleAccountMenu(page) {
  const button = (await page.waitForFunction(accountControl,{timeout:5000,polling:250},'button')).asElement();
  await press(page,button);
}

// O nome serve só para achar a pessoa na volta. Ele não vai para o histórico.
async function personName(page) {
  try {
    await toggleAccountMenu(page);
    const handle = await page.waitForFunction(accountControl,{timeout:5000,polling:250},'name');
    try { return await handle.jsonValue(); } finally { await handle.dispose(); }
  } catch {
    return null;
  } finally {
    // A tecla Esc ficaria presa com a aba sem desenho. O clique não fica.
    if (await page.evaluate(accountControl,'menu').catch(() => false)) await toggleAccountMenu(page).catch(() => {});
    await pause(700);
  }
}

// Quem acabou de criar a Página continua agindo como a pessoa. Troca pelo
// botão da própria Página. Se ela já está ativa, ou sem o botão, nada é
// clicado, e a conferência seguinte decide se a sessão continua. Devolve o
// nome da pessoa quando há para quem voltar.
async function becomePage(page, {id,name}, report) {
  let person = null;
  try {
    const handle = await page.waitForFunction(pageControl,{timeout:8000,polling:250},'switch',id,name);
    if (!handle.asElement()) return null;
    person = await personName(page);
    if (!person) report.push('Perfil pessoal não identificado antes da troca. A Página continuará ativa neste navegador.', 'diagnostic');
    report.push('Clique para trocar do perfil pessoal para a Página', 'attempt');
    await press(page,await element(page,'switch',{id,name}));
    if (await becomes(page,40,pageControl,'identify',id,name)) report.push('Página ativa no lugar do perfil pessoal', 'confirmed');
  } catch { /* A conferência do perfil ativo decide. */ }
  return person;
}

// Os últimos dias do plano e a criação do BM usam o perfil pessoal. A falha
// da volta não desfaz o que a sessão já confirmou na Página. Um aviso que
// surge com o menu aberto fecha o menu, por isso há uma segunda tentativa.
async function becomePerson(page, person, {id,name}, report) {
  if (await page.evaluate(accountControl,'person').catch(() => false)) return;
  for (let n = 0; n < 2; n++) {
    try {
      await visitPage(page,pageLink(id),report,'Página antes de voltar ao perfil pessoal',1000,pageRenderWait);
      if (!await page.evaluate(accountControl,'person')) {
        await dismissNotices(page,{id,name,selfId:id},report);
        await toggleAccountMenu(page);
        await press(page,(await page.waitForFunction(accountControl,{timeout:5000,polling:250},'choose',person)).asElement());
        if (!await becomes(page,40,accountControl,'person')) continue;
      }
      report.push('Perfil pessoal ativo de novo', 'confirmed');
      return;
    } catch { /* A segunda tentativa recomeça na Página. */ }
  }
  report.push('Não foi possível voltar para o perfil pessoal. A Página continua ativa neste navegador.', 'failed_recovery');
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

// O feed da Página carrega os posts aos poucos e troca por espaços vazios os
// que saem da tela (visto no Dolphin, 21/12/2026; na VPS, o post das 04:06
// não apareceu nos 15 s de espera). Cada passo da rolagem é conferido.
const scrollDown = () => window.scrollBy(0, Math.round(innerHeight * 0.6));
const scrollTop = () => window.scrollTo(0, 0);

// Textos do aquecimento que já aparecem no feed da Página.
async function postedTexts(page, texts, steps = 8) {
  const seen = new Set();
  for (let step = 0; step <= steps; step++) {
    for (const text of texts) {
      if (!seen.has(text) && await page.evaluate(pagePosts,text,null).catch(() => -1) > 0) seen.add(text);
    }
    if (step < steps) {
      await page.evaluate(scrollDown).catch(() => {});
      await pause(1000);
    }
  }
  await page.evaluate(scrollTop).catch(() => {});
  return seen;
}

// O post novo é o primeiro do feed. Desce aos poucos e volta ao topo.
async function findPost(page, text, before, steps = 16) {
  for (let step = 0; step < steps; step++) {
    if (await page.evaluate(pagePosts,text,before).catch(() => false) === true) return true;
    await page.evaluate(step % 8 === 7 ? scrollTop : scrollDown).catch(() => {});
    await pause(1250);
  }
  return false;
}

// Deixa o Postar pronto na tela. No editor em duas telas, passa pelo Avançar,
// que ainda não publica nada e pode ser repetido. Com a janela do navegador
// coberta, o Facebook não muda de tela (FB-008, 22/12/2026), e a publicação
// para aqui sem ser enviada.
async function finalScreen(page,proof,text) {
  for (let n = 0; n < 4; n++) {
    await pause(1500);
    let handle;
    try {
      handle = await page.waitForFunction(pageControl,{timeout:8000,polling:250},'next',proof.id,proof.name,text,proof.selfId);
    } catch (cause) {
      throw Object.assign(missing('next'),{cause});
    }
    const next = handle.asElement();
    if (!next) return;
    await press(page,next);
  }
  throw missing('next');
}

async function post(page,proof,text,report,authorize) {
  // Contar antes de abrir o editor, que pode sair do endereço da Página.
  const before = await page.evaluate(pagePosts,text,null);
  await press(page,await control(page,'post',proof,report));
  const editor = await element(page,'editor',proof,15000);
  const draft = await Promise.resolve().then(() => editor.evaluate(node => !!(node.innerText || '').trim())).catch(() => false);
  if (draft === true) report.push('O editor já tinha um rascunho. Ele foi substituído pelo texto do aquecimento.', 'diagnostic');
  await write(page,editor,text,{replace:draft === true});
  await finalScreen(page,proof,text);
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
  // O post pode levar alguns segundos para entrar no feed: a Página é aberta
  // de novo, 20 s depois, antes de desistir.
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1) await pause(20000);
    if (!await visitPage(page,pageLink(proof.id),report,'Conferir publicação na Página',1000,pageRenderWait)) return false;
    if (await findPost(page,text,before)) {
      report.push('Publicação encontrada na Página', 'confirmed');
      return true;
    }
  }
  return false;
}

export default async function warmPage(page,plan,report,proof,authorize) {
  if (!proof?.managed || !proof.admin || !proof.id || pageId(page.url()) !== proof.id) {
    throw Error('Página não confirmada. Nenhuma ação foi executada.');
  }
  const person = await becomePage(page,proof,report);
  try {
    return await actAsPage(page,plan,report,proof,authorize);
  } finally {
    if (person) await becomePerson(page,person,proof,report);
  }
}

async function actAsPage(page,plan,report,proof,authorize) {
  let actor;
  try {
    actor = await confirmActor(page,proof);
  } catch (error) {
    await describeActor(page,proof,report);
    throw error;
  }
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
    await describe(page,report,error,actor,term);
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
    // Um texto que já está na Página não é repetido: pareceria spam e a
    // conferência poderia achar o post antigo no lugar do novo.
    const seen = await postedTexts(page,posts);
    const fresh = posts.filter(text => !seen.has(text));
    const text = fresh[Math.floor(Math.random()*fresh.length)];
    if (!text) report.push('Todos os textos do aquecimento já aparecem na Página. Publicação ignorada para não repetir.', 'diagnostic');
    else try {
      if (await post(page,author,text,report,()=>authorize('publish',proof))) activity = 'publication';
      else report.push('Publicação sem confirmação. Confira a Página antes de repetir.', 'unverified');
    } catch (error) {
      await describe(page,report,error,author,text);
      report.push('Não foi possível confirmar o editor, o autor ou a publicação. Confira a Página antes de repetir.','unverified');
    }
  }
  if (!activity) throw Error('Nenhuma pesquisa ou publicação confirmada na Página. Confira o histórico e as publicações antes de retomar.');
  return activity;
}
