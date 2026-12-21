import { delay, rand, pick, chance, humanScroll, safeGoto, sleep } from '../human.mjs';
import { visitLink } from '../navigation.mjs';
import { getSearchTerms } from '../content.mjs';

const NEWS_SITES = [
  'https://www.google.com/search?q=noticias+do+dia',
  'https://news.google.com',
  'https://www.bbc.com',
  'https://en.wikipedia.org/wiki/Special:Random'
];

async function googleSearch(page, plan, step) {
  const lang = plan.language || 'en';
  const terms = getSearchTerms(lang);
  const term = pick(terms);
  if (!(await safeGoto(page, `https://www.google.com/search?q=${encodeURIComponent(term)}`, step, `Google: "${term}"`))) return;
  step.operation = 'rolagem dos resultados';
  await humanScroll(page, rand(2, 4));
  await delay(2000, 5000);

  step.operation = 'leitura dos resultados';
  const links = await page.$$('h3');
  if (links.length > 0) {
    const idx = rand(0, Math.min(links.length - 1, 3));
    step.operation = 'abertura do resultado';
    if (!(await visitLink(page, links[idx], step, 'Resultado do Google'))) return;
    await sleep(rand(3000, 8000));
    step.operation = 'rolagem do resultado';
    await humanScroll(page, rand(2, 5));
  }
}

async function youtubeWatch(page, plan, step) {
  const lang = plan.language || 'en';
  const terms = getSearchTerms(lang);
  const term = pick(terms);
  if (!(await safeGoto(page, `https://www.youtube.com/results?search_query=${encodeURIComponent(term)}`, step, `YouTube: "${term}"`))) return;
  await delay(2000, 4000);
  step.operation = 'rolagem dos resultados';
  await humanScroll(page, rand(1, 3));

  step.operation = 'leitura dos resultados';
  const videos = await page.$$('ytd-video-renderer a#video-title, a#video-title');
  if (videos.length > 0) {
    const idx = rand(0, Math.min(videos.length - 1, 4));
    step.operation = 'abertura do vídeo';
    if (!(await visitLink(page, videos[idx], step, 'Página de vídeo do YouTube'))) return;
    const watchTime = rand(30000, 90000);
    await sleep(watchTime);
    step.operation = 'rolagem da página do vídeo';
    await humanScroll(page, rand(1, 3));
  }
}

async function readNews(page, plan, step) {
  const site = pick(NEWS_SITES);
  if (!(await safeGoto(page, site, step, 'Notícias'))) return;
  step.operation = 'rolagem da página';
  await humanScroll(page, rand(3, 6));
  await delay(3000, 8000);

  step.operation = 'leitura dos links';
  const links = await page.$$('a');
  if (links.length > 5 && chance(60)) {
    const idx = rand(3, Math.min(links.length - 1, 20));
    step.operation = 'abertura da notícia';
    if (!(await visitLink(page, links[idx], step, 'Link de notícias'))) return;
    await sleep(rand(5000, 15000));
    step.operation = 'rolagem da notícia';
    await humanScroll(page, rand(2, 5));
  }
}

const ACTIVITIES = [
  ['Google', googleSearch],
  ['YouTube', youtubeWatch],
  ['Notícias', readNews]
];

// Somente falhas transitórias de leitura. Nunca expor no relatório os dados
// brutos da exceção, que podem conter uma URL privada ou conteúdo da página.
function recoverableReason(error) {
  for (const cause of [error, error?.cause]) {
    const message = cause?.message || '';
    if (cause?.name === 'TimeoutError' || /\b\w+\.\w+ timed out\b|\btimeout (?:of )?\d+\s*ms exceeded/i.test(message)) {
      return 'Tempo de resposta excedido.';
    }
    if (/Execution context was destroyed|Cannot find context with specified id|Node is detached from document|detached Frame/i.test(message)) {
      return 'O conteúdo da página mudou durante a leitura.';
    }
    if (/net::ERR_(?:TIMED_OUT|CONNECTION_RESET|CONNECTION_CLOSED|NAME_NOT_RESOLVED)\b/.test(message)) {
      return 'A conexão com o site falhou.';
    }
  }
}

async function runOptionalStep([name, run], page, plan, report) {
  const step = {
    operation: 'abertura da página',
    get hasCapture() { return report.hasCapture; },
    visit(label, status, visit, image) {
      report.visit(label, status, visit, image);
      if (status === 'error') this.failure = visit.reason || 'Falha ao abrir a página.';
    }
  };
  try {
    await run(page, plan, step);
  } catch (error) {
    const reason = recoverableReason(error);
    if (!reason) throw error;
    step.failure ||= reason;
  }
  // A etapa seguinte requer a mesma aba e o mesmo navegador.
  if (page.isClosed?.() || page.browser?.()?.connected === false) {
    throw new Error('A aba foi fechada ou o navegador desconectou durante a sessão.');
  }
  if (step.failure) {
    report.push(`${name} · ${step.operation} · ${step.failure} Etapa ignorada.`, 'failed_recovery');
  }
}

export default async function browse(page, plan, report) {
  const count = rand(2, 4);
  const shuffled = [...ACTIVITIES].sort(() => Math.random() - 0.5);
  for (let i = 0; i < count && i < shuffled.length; i++) {
    await runOptionalStep(shuffled[i], page, plan, report);
    await delay(3000, 8000);
  }
}
