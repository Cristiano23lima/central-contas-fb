import test from 'node:test';
import assert from 'node:assert/strict';
import { createReport } from '../agent/history.mjs';
import { inspectDocument } from '../agent/navigation.mjs';
import warmPage, { accountControl, pageControl, pagePosts, publishState } from '../agent/routines/warm-page.mjs';
import { pageLink, pageRenders } from '../agent/routines/create-page.mjs';
import { documentOf, el } from './helpers/mini-dom.js';

// Telas vistas no AdsPower em 22/12/2026, na FB-007: quem acabou de criar a
// Página continua agindo como a pessoa, e a sessão da Página parava com “Não
// foi possível confirmar o perfil ativo”. Aqui o código do agente roda de
// verdade sobre uma cópia dessas telas.
const pageIdFb = '61597779365083', pageName = 'Sarah MacDonald', otherId = '61590000000001';
const person = 'Pessoa da Conta', otherPage = 'Outra Página';
const home = pageLink(pageIdFb);
const link = (path, name) => el('a', { href: new URL(path, 'https://www.facebook.com').href, 'aria-label': name }, name);
const button = (name, onclick, attrs = {}) => el('div', { role: 'button', 'aria-label': name, onclick, ...attrs }, name);

const personBar = () => [link('/', 'Facebook'), link('/', 'Página inicial'), link('/reel/', 'Reels'),
  link('/friends/', 'Amigos'), link('/marketplace/', 'Marketplace'), link('/groups/', 'Grupos')];
const pageBar = id => [link('/', 'Facebook'), link('/', 'Página inicial'), link('/reel/', 'Reels'),
  link('/pages/', 'Páginas'), link('/professional_dashboard/', 'Painel profissional'), link(`/${id}/ad_center/`, 'Central de Anúncios')];

// Os dois avisos da primeira troca. O da frente esconde o de trás.
const pushNotice = (close, attrs) => el('div', { role: 'alertdialog', 'aria-label': 'Solicitação de notificações push', ...attrs },
  el('span', {}, 'Para permitir ou bloquear notificações no navegador do Facebook, acesse as configurações do seu navegador.'),
  button('Fechar', close));
const welcomeNotice = (use, attrs, title = 'Bem-vindo(a) à sua nova Página!') => el('div', { role: 'dialog', 'aria-labelledby': 'boas-vindas', ...attrs },
  el('h2', { id: 'boas-vindas' }, title), link('/help/', 'Saiba como trocar'),
  el('input', { role: 'switch', 'aria-label': 'Notificações da Página no seu perfil' }),
  el('input', { role: 'switch', 'aria-label': 'Emails promocionais e de marketing sobre sua Página' }),
  button('Usar Página', use));

// Navegador de mentira com o estado do Facebook. options muda o que ele faz.
function facebook(t, options = {}) {
  const state = { actor: 'person', address: home, notices: [], menu: false, more: false, search: false, typed: '',
    composer: false, settings: false, text: '', posts: [], steps: [], firstSwitch: true, pending: null, ...options };
  const step = text => state.steps.push(text);
  const reload = () => Object.assign(state, { menu: false, more: false, search: false, typed: '', composer: false, settings: false, text: '' });
  const become = who => () => {
    step(who === 'person' ? 'trocar para a pessoa' : 'trocar para a Página' + (state.menu ? ' com o menu aberto' : ''));
    if (who === 'person' && state.returns === false) return;
    state.actor = who;
    reload();
    // Os avisos da primeira troca surgem na tela seguinte, não na hora.
    if (who === pageIdFb && state.firstSwitch) state.pending = ['push', 'welcome'];
  };
  const close = name => () => { step('fechar ' + name); if (state.stuck !== name) state.notices = state.notices.filter(n => n !== name); };
  const publish = () => { step('postar'); state.posts.push(state.text); reload(); };

  function screen() {
    const asPerson = state.actor === 'person';
    const covered = state.notices.length ? { 'aria-hidden': 'true' } : {};
    const banner = el('div', { role: 'banner' }, ...(asPerson ? personBar() : pageBar(state.actor)),
      button('Conta, seu perfil', () => {
        state.menu = !state.menu;
        // O aviso atrasado fecha o menu que acabou de abrir.
        if (state.late === 'menu' && !asPerson) { state.late = null; state.menu = false; state.notices = ['push']; }
      }));
    const route = new URL(state.address).pathname;
    const onPage = route === '/profile.php' && new URL(state.address).searchParams.get('id') === pageIdFb;
    const offer = asPerson && onPage && state.offer !== false;
    const nav = el('div', { role: 'navigation', 'aria-label': 'Navegação na Página' },
      el('h2', {}, 'Gerenciar Página'), el('h3', {}, pageName),
      ...(offer ? [el('div', {}, `Troque para a Página de ${pageName} para realizar mais ações`, button('Alternar', become(pageIdFb)))] : []));
    const main = el('div', { role: 'main' },
      ...(onPage ? [el('h1', {}, pageName)] : []),
      ...(offer ? [el('div', {}, el('span', {}, `Troque para a Página de ${pageName} para começar a gerenciá-la.`),
        el('div', {}, button('Trocar agora', become(pageIdFb))))] : []),
      ...(onPage && !asPerson ? [
        button('Ver mais opções de configurações de perfil', () => {
          // Clique perdido: a tela acabou de abrir e ainda não responde.
          if (state.late === 'click') { state.late = null; return; }
          state.more = true;
          if (state.late === 'search') { state.late = null; state.more = false; state.notices = ['push']; }
        }),
        button('No que você está pensando?', () => { step('abrir editor'); state.composer = true; })] : []),
      ...(/\/search\/$/.test(route) ? [el('h2', {}, 'Resultados da pesquisa')] : []));
    const windows = [];
    if (state.menu) windows.push(el('div', { role: 'dialog', 'aria-label': 'Seu perfil' },
      ...(state.nameless ? [] : [link('/me/', asPerson ? person : pageName)]),
      ...(asPerson ? [button('Trocar para ' + pageName, become(pageIdFb))] : [button('Trocar para ' + person, become('person'))]),
      button('Trocar para ' + otherPage, become(otherId)), button('Ver todos os perfis')));
    if (state.more) windows.push(el('div', { role: 'menu' }, el('div', { role: 'menuitem' }, 'Status da conta'),
      el('div', { role: 'menuitem', onclick: () => { state.more = false; state.search = true; } }, 'Pesquisar')));
    if (state.search) windows.push(el('div', { role: 'dialog', 'aria-label': 'Pesquisar nesta Página' },
      el('input', { type: 'search', value: state.typed, ontype: text => { state.typed = text; },
        onkey: () => {
          step('pesquisar ' + state.typed);
          const term = state.typed;
          reload();
          state.address = `https://www.facebook.com/profile/${pageIdFb}/search/?q=` + encodeURIComponent(term);
        } })));
    // Editor da FB-007, com o Postar na mesma tela, ou o da FB-008, com Avançar.
    if (state.composer && !state.settings) windows.push(el('div', { role: 'dialog', 'aria-label': 'Criar post' }, el('h2', {}, 'Criar post'), el('span', {}, pageName),
      el('div', { role: 'textbox', contenteditable: 'true', ontype: text => { state.text = text; } }, state.text),
      ...(state.twoScreens ? [
        el('div', { role: 'dialog', 'aria-label': 'Criar post' }, el('h2', {}, 'Criar post'), button('Fechar diálogo do compositor')),
        button('Avançar', () => { step('avançar'); state.settings = !state.covered; }, state.text ? {} : { 'aria-disabled': 'true' })
      ] : [button('Postar', publish)])));
    if (state.composer && state.settings) windows.push(el('div', { role: 'dialog', 'aria-label': 'Criar post' }, el('h2', {}, 'Configurações do post'),
      el('div', { role: 'dialog', 'aria-label': 'Configurações do post' }, el('h2', {}, 'Configurações do post'), button('Voltar')),
      el('div', {}, el('span', {}, 'Prévia do post'), el('div', {}, state.preview ?? state.text)),
      button('Público do post Público'), button('Opções de programação Publique agora'), button('Compartilhar no story Desativado'),
      el('input', { role: 'switch', 'aria-label': 'Turbinar post', 'aria-checked': String(!!state.boost) }),
      button('Salvar post como rascunho'), button('Postar', publish),
      el('div', { 'aria-hidden': 'true', 'data-hidden': '' }, el('div', { role: 'textbox', contenteditable: 'true' }))));
    const front = state.notices.map((name, i) => (name === 'push' ? pushNotice : welcomeNotice)(close(name), i ? { 'aria-hidden': 'true' } : {}));
    return el('body', {}, el('div', covered, banner, nav, main, ...windows), ...front);
  }

  t.mock.method(globalThis, 'setTimeout', fn => { fn(); return 0; });
  globalThis.KeyboardEvent = class { constructor(type, init) { Object.assign(this, init, { type }); } };
  t.after(() => { delete globalThis.location; delete globalThis.document; delete globalThis.KeyboardEvent; });
  async function evaluate(fn, ...args) {
    if (fn === pageRenders) return !state.hidden;
    if (fn === inspectDocument) return { url: state.address, title: pageName, ready: true };
    if (fn === pagePosts) {
      const count = state.posts.filter(text => text === args[0]).length;
      return args[1] == null ? count : count > args[1];
    }
    globalThis.location = new URL(state.address);
    globalThis.document = documentOf(screen());
    return fn(...args);
  }
  const page = {
    url: () => state.address,
    async goto(url) {
      reload();
      state.notices = state.pending || state.notices.filter(name => name !== state.stuck);
      state.pending = null;
      state.address = !/\/me\/$/.test(url) ? url : state.actor === 'person' ? pageLink('100000000000001') : pageLink(state.actor);
      step('abrir ' + (state.address === home ? 'Página' : 'outro endereço'));
      return { status: () => 200, url: () => state.address, request: () => ({ redirectChain: () => [] }) };
    },
    evaluate,
    async waitForFunction(fn, opts, ...args) {
      assert.ok(opts.polling, 'sem polling, a espera nunca termina com a aba sem desenho');
      const value = await evaluate(fn, ...args);
      if (!value) throw Object.assign(Error('timeout'), { name: 'TimeoutError' });
      // Com a aba coberta, clique e teclado de verdade ficam presos até expirar.
      const real = act => async input => { if (state.hidden) throw Error('Input timed out'); return act(input); };
      const handle = { click: real(() => value.click()), type: real(text => value.type(text)), press: real(key => value.key(key)),
        evaluate: async (inner, ...rest) => inner(value, ...rest) };
      return { asElement: () => value.tag ? handle : null, jsonValue: async () => value, dispose: async () => {} };
    }
  };
  const report = createReport();
  const authorize = options.authorize || (async action => step('Central autorizou ' + action));
  const run = () => warmPage(page, { page_category_label: 'Shopping & retail', page_posts: ['New week, new deals.'] }, report,
    { managed: true, admin: true, id: pageIdFb, name: pageName }, authorize);
  const messages = () => report.serialize().map(event => event.message);
  return { state, run, evaluate, report, messages, steps: state.steps };
}
const ask = (fb, action, name = pageName, id = pageIdFb) => fb.evaluate(pageControl, action, id, name, null, pageIdFb);

test('troca de perfil: só o botão da própria Página serve, na área principal ou no menu lateral', async t => {
  const fb = facebook(t);
  assert.equal(await ask(fb, '?identify'), 'perfil ativo não confirmado');
  assert.equal((await ask(fb, 'switch')).getAttribute('aria-label'), 'Trocar agora');
  assert.equal(await ask(fb, '?switch'), 'ok');
  // Sem o botão da área principal, vale o do menu lateral da Página.
  const { document } = globalThis;
  const main = document.querySelector('[role="main"]');
  main.children.splice(1);
  assert.equal(pageControl('switch', pageIdFb, pageName).getAttribute('aria-label'), 'Alternar');
  assert.deepEqual(fb.steps, []);
  // Em outro endereço, com outro nome ou sem o botão, nada é devolvido.
  assert.equal(await ask(fb, 'switch', otherPage), false);
  assert.equal(await ask(fb, 'switch', pageName, otherId), false);
  fb.state.offer = false;
  assert.equal(await ask(fb, '?switch'), 'botão de troca para a Página ausente');
  // Um cartão que fala de outra Página não serve.
  const card = el('div', {}, `Troque para a Página de ${otherPage}`, button('Trocar agora'));
  document.querySelector('[role="navigation"]').children.length = 0;
  main.children.push(card);
  card.parentElement = main;
  globalThis.document = document;
  assert.equal(pageControl('switch', pageIdFb, pageName), false);
});

test('troca de perfil: Página já ativa não tem o que trocar. Com outra Página ativa, o botão continua valendo', async t => {
  const fb = facebook(t, { actor: pageIdFb });
  assert.equal(await ask(fb, 'switch'), true);
  assert.equal(await ask(fb, 'identify'), 'self');
  fb.state.actor = 'person';
  await ask(fb, 'switch');
  const banner = globalThis.document.querySelector('[role="banner"]');
  banner.children.splice(3, 3, link(`/${otherId}/ad_center/`, 'Central de Anúncios'));
  assert.equal(pageControl('identify', pageIdFb, pageName), 'conflict');
  assert.equal(pageControl('switch', pageIdFb, pageName).getAttribute('aria-label'), 'Trocar agora');
});

test('primeira troca: os dois avisos são fechados sem mexer nas opções. “Usar Página” não vale em outra janela', async t => {
  const fb = facebook(t, { actor: pageIdFb, notices: ['push', 'welcome'] });
  assert.equal(await ask(fb, '?search'), 'janela aberta');
  assert.equal(await ask(fb, '?dismiss'), 'ok');
  assert.deepEqual(fb.steps, []);
  assert.match(await ask(fb, 'dismiss'), /^Para permitir ou bloquear notificações/);
  assert.equal(await ask(fb, 'dismiss'), 'Bem-vindo(a) à sua nova Página!');
  assert.deepEqual(fb.steps, ['fechar push', 'fechar welcome']);
  assert.equal(await ask(fb, 'dismiss'), false);
  assert.equal(await ask(fb, '?search'), 'ok');

  for (const [title, expected] of [['Welcome to your new Page!', 'ok'], ['Convide amigos para a sua Página', 'aviso sem botão de fechar']]) {
    const body = globalThis.document.body;
    const notice = welcomeNotice(() => {}, {}, title);
    body.children.splice(1, body.children.length, notice);
    notice.parentElement = body;
    assert.equal(pageControl('?dismiss', pageIdFb, pageName, null, pageIdFb), expected);
    assert.ok(notice.querySelectorAll('input').every(option => option.clicks === 0));
  }
});

test('menu da conta: diz quem está ativo e só escolhe a pessoa pelo nome exato', async t => {
  const fb = facebook(t);
  const look = (action, name) => fb.evaluate(accountControl, action, name);
  assert.equal(await look('person'), true);
  assert.equal(await look('name'), false);
  (await look('button')).click();
  assert.equal(await look('name'), person);
  fb.state.actor = pageIdFb;
  assert.equal(await look('person'), false);
  // Do lado da Página, o primeiro nome do menu é o da Página, não o da pessoa.
  assert.equal(await look('name'), false);
  assert.equal((await look('choose', person)).getAttribute('aria-label'), 'Trocar para ' + person);
  assert.equal(await look('choose', 'Pessoa'), false);
  assert.equal(await look('choose', ''), false);
  const menu = globalThis.document.querySelector('[role="dialog"]');
  const twin = button('Trocar para ' + person);
  menu.children.push(twin);
  twin.parentElement = menu;
  assert.equal(accountControl('choose', person), false);
  globalThis.location = new URL('https://example.org/');
  assert.equal(accountControl('person'), false);
});

test('sessão que começa no perfil pessoal: troca para a Página, pesquisa, publica e volta para a pessoa', async t => {
  const fb = facebook(t);
  assert.equal(await fb.run(), 'publication');
  assert.deepEqual(fb.steps, ['trocar para a Página', 'abrir Página', 'fechar push', 'fechar welcome', 'pesquisar Shopping & retail',
    'abrir Página', 'abrir Página', 'abrir editor', 'Central autorizou publish', 'postar', 'abrir Página',
    'abrir Página', 'trocar para a pessoa']);
  assert.deepEqual(fb.state.posts, ['New week, new deals.']);
  assert.equal(fb.state.actor, 'person');
  const rows = fb.report.serialize();
  assert.ok(rows.some(e => e.message === 'Página ativa no lugar do perfil pessoal' && e.status === 'confirmed'));
  assert.ok(rows.some(e => e.message === 'Pesquisa dentro da Página · Shopping & retail' && e.status === 'confirmed'));
  assert.deepEqual(rows.filter(e => !['attempt', 'confirmed', 'dismissed', 'loaded'].includes(e.status)), []);
  assert.equal(rows.at(-1).message, 'Perfil pessoal ativo de novo');
  // O nome da pessoa serve só para a volta. Ele não vai para a Central.
  assert.ok(!JSON.stringify(rows).includes(person));
});

test('janela coberta ou minimizada: a sessão inteira segue pelo documento, sem clique nem tecla de verdade', async t => {
  const fb = facebook(t, { hidden: true });
  assert.equal(await fb.run(), 'publication');
  assert.deepEqual(fb.steps.filter(s => /^(trocar|pesquisar|postar)/.test(s)),
    ['trocar para a Página', 'pesquisar Shopping & retail', 'postar', 'trocar para a pessoa']);
  assert.equal(fb.state.actor, 'person');
  assert.deepEqual(fb.report.serialize().filter(e => ['failed_recovery', 'unverified', 'error'].includes(e.status)), []);
});

test('aviso atrasado que fecha o menu, ou clique perdido: a pesquisa e a volta recomeçam uma vez', async t => {
  for (const [late, notices] of [['search', 1], ['menu', 1], ['click', 0]]) {
    await t.test(late, async t => {
      const fb = facebook(t, { late, firstSwitch: false });
      assert.equal(await fb.run(), 'publication');
      assert.equal(fb.steps.filter(s => s === 'fechar push').length, notices);
      assert.equal(fb.steps.filter(s => s.startsWith('pesquisar')).length, 1);
      assert.equal(fb.steps.filter(s => s === 'postar').length, 1);
      assert.ok(fb.messages().includes('Pesquisa dentro da Página · Shopping & retail'));
      assert.equal(fb.state.actor, 'person');
      assert.equal(fb.messages().at(-1), 'Perfil pessoal ativo de novo');
    });
  }
});

test('aviso que não sai com o clique não conta como fechado: a Página é reaberta e a pesquisa continua', async t => {
  const fb = facebook(t, { stuck: 'welcome' });
  assert.equal(await fb.run(), 'publication');
  const messages = fb.messages();
  assert.ok(messages.includes('Aviso que não fechou com o clique: Bem-vindo(a) à sua nova Página!'));
  assert.ok(!messages.includes('Aviso fechado: Bem-vindo(a) à sua nova Página!'));
  assert.equal(messages.filter(m => m === 'Reabrir a Página para sair do aviso').length, 1);
  assert.ok(messages.includes('Pesquisa dentro da Página · Shopping & retail'));
});

// Visto no AdsPower em 22/12/2026, na FB-008: o editor tem “Avançar” no lugar
// do “Postar”, que fica na tela seguinte, “Configurações do post”.
test('editor em duas telas: Avançar abre as configurações, e a Central autoriza antes do Postar', async t => {
  const fb = facebook(t, { twoScreens: true });
  assert.equal(await fb.run(), 'publication');
  assert.deepEqual(fb.steps.slice(fb.steps.indexOf('abrir editor'), fb.steps.indexOf('postar') + 1),
    ['abrir editor', 'avançar', 'Central autorizou publish', 'postar']);
  assert.deepEqual(fb.state.posts, ['New week, new deals.']);
  assert.equal(fb.state.actor, 'person');
});

test('editor em duas telas: a segunda tela só publica com a prévia certa e nenhuma opção ligada', async t => {
  const text = 'New week, new deals.';
  const fb = facebook(t, { actor: pageIdFb, twoScreens: true, composer: true });
  const look = action => fb.evaluate(pageControl, action, pageIdFb, pageName, text, pageIdFb);
  // Sem o texto, ou com o Avançar ainda desativado, nada é devolvido.
  assert.equal(await look('next'), false);
  fb.state.text = text;
  assert.equal((await look('next')).getAttribute('aria-label'), 'Avançar');
  assert.equal(await look('?publish'), 'botão Postar ausente ou repetido');
  fb.state.settings = true;
  assert.equal(await look('next'), true);
  assert.equal(await look('?publish'), 'ok');
  // Com a janela ainda aberta, o envio não terminou, mesmo com o campo vazio.
  assert.equal(await fb.evaluate(publishState, text), false);
  fb.state.notices = ['push'];
  assert.equal(await fb.evaluate(publishState, text), 'modal');
  fb.state.notices = [];
  fb.state.boost = true;
  assert.equal(await look('?publish'), 'opção ligada nas configurações do post');
  assert.equal(await look('publish'), false);
  fb.state.boost = false;
  fb.state.preview = 'Outro texto.';
  assert.equal(await look('?publish'), 'prévia diferente do texto do aquecimento');
  assert.equal(await look('publish'), false);
  fb.state.preview = null;
  fb.state.actor = otherId;
  assert.equal(await look('?publish'), 'perfil ativo é outro');
  assert.deepEqual(fb.state.posts, []);
  fb.state.actor = pageIdFb;
  assert.equal(await look('publish'), true);
  assert.deepEqual(fb.state.posts, [text]);
  assert.equal(await fb.evaluate(publishState, text), 'done');
});

test('janelas do editor não são avisos. A pergunta e o aviso por cima dele continuam respondidos', async t => {
  const fb = facebook(t, { actor: pageIdFb, twoScreens: true, composer: true, settings: true, text: 'New week, new deals.' });
  assert.equal(await ask(fb, '?dismiss'), 'aviso ausente');
  // Por cima da segunda tela, mesmo sem o aria-hidden que o Facebook costuma pôr.
  const body = globalThis.document.body;
  const over = window => { body.children.splice(1, body.children.length, window); window.parentElement = body; };
  const original = button('Postar original');
  over(el('div', { role: 'dialog' }, el('h2', {}, 'Escolha a versão do seu post'), button('Usar sugestão'), original));
  assert.equal(pageControl('original', pageIdFb, pageName, null, pageIdFb), true);
  assert.equal(original.clicks, 1);
  const later = button('Agora não');
  over(el('div', { role: 'dialog' }, el('h2', {}, 'Facilite o contato com você'), 'Adicione um botão do WhatsApp.', button('Adicionar botão'), later));
  assert.equal(pageControl('dismiss', pageIdFb, pageName, null, pageIdFb), 'Facilite o contato com você');
  assert.equal(later.clicks, 1);
  // Editor ainda carregando: só o título e “Fechar”.
  const close = button('Fechar');
  body.children.splice(0, 1);
  fb.state.composer = false;
  await ask(fb, 'switch');
  const loading = el('div', { role: 'dialog', 'aria-label': 'Criar post' }, 'Criar post, carregando', close);
  globalThis.document.body.children.push(loading);
  loading.parentElement = globalThis.document.body;
  assert.equal(pageControl('dismiss', pageIdFb, pageName, null, pageIdFb), false);
  assert.equal(close.clicks, 0);
});

test('editor em duas telas com a janela coberta: nada é publicado, e a sessão vale pela pesquisa', async t => {
  const fb = facebook(t, { twoScreens: true, hidden: true, covered: true });
  assert.equal(await fb.run(), 'search');
  assert.deepEqual(fb.state.posts, []);
  assert.ok(!fb.steps.includes('Central autorizou publish'));
  assert.ok(fb.messages().some(m => m.startsWith('Botão Postar ou Avançar não apareceu')));
  assert.equal(fb.state.actor, 'person');
});

test('Página que já estava ativa: nada é trocado no começo nem no fim', async t => {
  const fb = facebook(t, { actor: pageIdFb });
  assert.equal(await fb.run(), 'publication');
  assert.ok(!fb.steps.some(s => s.startsWith('trocar')));
  assert.equal(fb.state.actor, pageIdFb);
  assert.ok(!fb.messages().some(m => /perfil pessoal/.test(m)));
});

test('sem o botão de troca, a sessão para sem publicar e o histórico diz o que havia na tela', async t => {
  const fb = facebook(t, { offer: false });
  await assert.rejects(fb.run(), /Não foi possível confirmar o perfil ativo/);
  assert.deepEqual(fb.steps, []);
  assert.deepEqual(fb.messages(), ['Página não confirmada como perfil ativo (motivo: perfil ativo não confirmado). Na tela: endereço /profile.php · página []']);
  assert.ok(!JSON.stringify(fb.report.serialize()).includes(person));
});

test('falha depois da troca ainda devolve o navegador para a pessoa', async t => {
  const fb = facebook(t, { authorize: async () => { throw Error('Plano interrompido.'); } });
  assert.equal(await fb.run(), 'search');
  assert.deepEqual(fb.state.posts, []);
  assert.ok(fb.messages().includes('Detalhe técnico: Plano interrompido.'));
  assert.equal(fb.state.actor, 'person');
});

test('sem achar o nome da pessoa, a sessão segue e o histórico avisa que a Página continua ativa', async t => {
  const fb = facebook(t, { nameless: true });
  assert.equal(await fb.run(), 'publication');
  assert.equal(fb.state.actor, pageIdFb);
  assert.equal(fb.messages()[0], 'Perfil pessoal não identificado antes da troca. A Página continuará ativa neste navegador.');
});

test('volta sem sucesso não desfaz a sessão: o histórico avisa que a Página continua ativa', async t => {
  const fb = facebook(t, { returns: false });
  assert.equal(await fb.run(), 'publication');
  assert.equal(fb.steps.filter(s => s === 'trocar para a pessoa').length, 2);
  const last = fb.report.serialize().at(-1);
  assert.equal(last.message, 'Não foi possível voltar para o perfil pessoal. A Página continua ativa neste navegador.');
  assert.equal(last.status, 'failed_recovery');
});
