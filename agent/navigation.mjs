// Keep credentials, query parameters and fragments out of the activity log.
const privatePath = /\/(?:auth|login|log-in|signin|sign-in|oauth2?|checkpoint|challenge|recover|reset|password|verify|token|messages|inbox|account|checkout|payment)(?:[/.]|$)/i;
const secret = /\b(?:[a-z\d_-]{36,}|[^\s/]+@[^\s/]+)\b/gi;

function webUrl(input) {
  try {
    const url = new URL(input);
    if (/^https?:$/.test(url.protocol)) return url;
  } catch { /* no accessible document */ }
}

export function publicUrl(input) {
  const url = webUrl(input);
  if (!url) return '';
  const path = url.pathname.replace(/;.*/, '').split(privatePath)[0];
  return (url.origin + path.replace(secret, '…') + (privatePath.test(url.pathname) ? '/…' : '')).slice(0, 320);
}

function sameDocument(a, b) {
  const left = webUrl(a), right = webUrl(b);
  if (!left || !right) return false;
  left.hash = right.hash = '';
  return left.href === right.href;
}

// Executed inside the main document. Do not return body text or form values.
export function inspectDocument() {
  const sample = (document.body?.innerText || '').trim().slice(0, 450);
  const blocked = /captcha|access denied|just a moment|verify (you|that)|are you (a )?human|unusual traffic|tráfego incomum|verifique se|confirme que|acesso negado|checking your browser|before you continue|antes de continuar|sign in to continue|faça login para continuar|page not found|página não encontrada/i;
  return {
    url: location.href,
    title: document.title,
    ready: document.readyState !== 'loading' && !!sample,
    restricted: !!document.querySelector('input[type="password"], iframe[src*="captcha"], #challenge-form') ||
      /\b(log in|login|entrar no facebook|sign in|checkpoint|security check)\b/i.test(document.title) ||
      blocked.test(document.title + ' ' + sample),
    clip: { x: scrollX, y: scrollY, width: Math.min(720, innerWidth), height: Math.min(270, innerHeight), scale: 0.7 }
  };
}

function outcome(visit, doc) {
  const code = visit.http;
  if (code >= 400) return ['error', 'O servidor retornou um erro.'];
  if (!doc || !visit.final) return ['unverified', 'Não foi possível verificar o documento aberto.'];
  if (doc.restricted) return ['unverified', 'Possível tela de acesso, verificação ou bloqueio.'];
  if (visit.redirected) return ['redirected', 'O destino mudou durante a navegação.'];
  if (!code) return ['unverified', 'Sem resposta HTTP do documento principal.'];
  if (code < 200 || code >= 300 || code === 204 || code === 205 || !doc.ready)
    return ['unverified', 'Conteúdo da página não confirmado.'];
  return ['loaded'];
}

async function capture(page, doc) {
  const url = webUrl(doc.url);
  // Only the public entry points selected by the browsing routine, never
  // arbitrary outbound links, personal feeds or account screens.
  if (!url || !['www.google.com/search', 'www.youtube.com/results', 'www.bbc.com/', 'news.google.com/']
    .includes(url.hostname + url.pathname)) return;
  try {
    if (url.username || url.password || page.url() !== doc.url ||
        [...url.searchParams.keys()].some(key => !['q', 'search_query'].includes(key))) return;
    const image = await page.screenshot({
      type: 'jpeg', quality: 45, encoding: 'base64', clip: doc.clip, captureBeyondViewport: false
    });
    if (page.url() === doc.url && image.length <= 32000) return image;
  } catch { /* The screenshot is optional. */ }
}

function navigationError(error) {
  if (protocolTimeout(error)) return 'O navegador parou de responder durante a navegação.';
  if (error?.name === 'TimeoutError') return 'Tempo limite de navegação excedido.';
  return error?.message?.match(/net::ERR_[A-Z0-9_]+/)?.[0] || 'Falha ao abrir o destino.';
}

function protocolTimeout(error) {
  return /\b\w+\.\w+ timed out\b/i.test(error?.message || '');
}

export class PageContentTimeout extends Error {}

// DOMContentLoaded pode ocorrer antes de o aplicativo renderizar o primeiro
// texto. Aguarde na mesma aba e inspecione o destino e as restrições de novo.
async function waitForContent(page, url, timeout) {
  try {
    const handle = await page.waitForFunction(expected => location.href !== expected ||
      (document.readyState !== 'loading' && !!document.body?.innerText?.trim()) ||
      !!document.querySelector('input[type="password"], iframe[src*="captcha"], #challenge-form'),
    { timeout, polling: 250 }, url);
    await handle.dispose();
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
  }
  return page.evaluate(inspectDocument);
}

async function record(page, report, label, requested, response, { popup = false, unchanged = false, preview = false, contentTimeout = 0 } = {}) {
  const visit = { requested: publicUrl(requested), popup };
  let doc;
  let waited = false;
  try {
    visit.http = response?.status();
    if (!unchanged) {
      doc = await page.evaluate(inspectDocument);
      if (contentTimeout > 0 && visit.http === 200 && doc?.ready === false && !doc.restricted &&
          sameDocument(requested,doc.url) && sameDocument(response.url(),doc.url) &&
          !response.request().redirectChain().length) {
        waited = true;
        doc = await waitForContent(page,doc.url,contentTimeout);
      }
      visit.final = publicUrl(doc.url);
      const actual = webUrl(doc.url);
      if (actual && !privatePath.test(actual.pathname)) {
        visit.title = doc.title.replace(/https?:\/\/\S+/gi, publicUrl).replace(secret, '…').slice(0, 160);
      }
      visit.redirected = !!response?.request().redirectChain().length ||
        !!(requested && actual && !sameDocument(requested, doc.url)) ||
        !!(response && !sameDocument(response.url(), doc.url));
      if (actual && privatePath.test(actual.pathname)) doc.restricted = true;
    }
  } catch (error) {
    if (protocolTimeout(error)) {
      const reason = 'O navegador parou de responder ao verificar o conteúdo da página.';
      report.visit(label, 'error', { ...visit, reason });
      throw new Error(reason, { cause: error });
    }
    doc = null;
  }
  const [status, reason] = unchanged ? ['unverified', 'O clique não gerou uma nova página observável.'] : outcome(visit, doc);
  if (waited && status === 'unverified' && doc?.ready === false && visit.final && !doc.restricted && !visit.redirected) {
    const message = 'HTTP 200, mas o conteúdo da página não apareceu dentro do prazo.';
    report.visit(label, status, { ...visit, reason: message });
    throw new PageContentTimeout(message);
  }
  const image = preview && status === 'loaded' && !report.hasCapture ? await capture(page, doc) : undefined;
  report.visit(label, status, { ...visit, reason }, image);
  if (doc?.restricted && [requested,doc.url].some(url => /(^|\.)facebook\.com$/i.test(webUrl(url)?.hostname))) {
    throw new Error('Possível tela de acesso ou verificação do Facebook. Confira o perfil no Dolphin antes de retomar.');
  }
  // O chamador só pode interagir na aba original se o documento foi confirmado.
  return status === 'loaded' && !popup;
}

// Uma tela com dados preenchidos pergunta “Sair do site?”. A pergunta trava a
// aba e a navegação até expirar, como na criação das Páginas da FB-007 e da
// FB-008 (21/12/2026). Quem chama já decidiu sair: aceite só essa pergunta.
export async function goTo(page, url, options) {
  const answer = dialog => (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()).catch(() => {});
  page.on?.('dialog', answer);
  try { return await page.goto(url, options); } finally { page.off?.('dialog', answer); }
}

export async function visitPage(page, url, report, label, waitMs, { contentTimeout = 0 } = {}) {
  let response;
  const timeout = Math.min(page.getDefaultNavigationTimeout?.() || 30000, 30000);
  try {
    response = await goTo(page, url, { waitUntil: 'domcontentloaded', timeout });
  } catch (error) {
    const reason = navigationError(error);
    report.visit(label, 'error', { requested: publicUrl(url), reason });
    if (protocolTimeout(error) || (error?.name === 'TimeoutError' && /(^|\.)facebook\.com$/i.test(webUrl(url)?.hostname))) {
      throw new Error(reason, { cause: error });
    }
    return false;
  }
  if (waitMs) await new Promise(resolve => setTimeout(resolve, waitMs));
  return record(page, report, label, url, response, { preview: true, contentTimeout });
}

// Subscribe before clicking. A popup or SPA route may have no observable HTTP response.
// In that case never attribute the source tab's status or screenshot to the target.
export async function visitLink(page, element, report, label) {
  const before = page.url();
  let requested;
  try {
    requested = await element.evaluate(el => el.closest('a[href]')?.href || '');
  } catch (error) {
    // O elemento pode ter desaparecido ou a aba pode estar travada.
    // Não tente clicar após falhar ao inspecionar o destino.
    const reason = protocolTimeout(error) || error?.name === 'TimeoutError'
      ? 'Tempo de resposta excedido ao verificar o link.' : 'Não foi possível verificar o link.';
    report.visit(label, 'error', { requested: '', reason });
    return false;
  }
  const controller = new AbortController();
  let onPopup;
  const popup = new Promise(resolve => {
    onPopup = tab => resolve({ tab });
    page.on('popup', onPopup);
  });
  try {
    const navigation = page.waitForNavigation({
      waitUntil: 'domcontentloaded', timeout: 8000, signal: controller.signal
    }).then(response => ({ response }), error => ({ error }));
    await element.click();
    const { tab, response, error } = await Promise.race([popup, navigation]);
    if (tab) {
      await tab.waitForFunction(() => location.href !== 'about:blank' && document.readyState !== 'loading',
        { timeout: 5000 }).then(handle => handle.dispose()).catch(() => {});
      return record(tab, report, label, requested, null, { popup: true });
    }
    if (error && error.name !== 'TimeoutError') throw error;
    return record(page, report, label, requested, response, { unchanged: !response && page.url() === before });
  } catch (error) {
    report.visit(label, 'error', { requested: publicUrl(requested), reason: navigationError(error) });
    return false;
  } finally {
    page.off('popup', onPopup);
    controller.abort();
  }
}
