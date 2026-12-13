import { delay, rand, pick, chance, humanScroll, safeGoto, sleep } from '../human.mjs';

const SEARCH_TERMS = [
  'receitas fáceis', 'previsão do tempo', 'notícias hoje', 'como fazer bolo',
  'melhores filmes 2026', 'resultado futebol', 'decoração casa', 'viagens baratas',
  'como economizar dinheiro', 'dicas de saúde', 'exercícios em casa', 'receita de pão',
  'curiosidades do mundo', 'tecnologia 2026', 'melhores séries', 'como plantar em casa',
  'organizar cozinha', 'presentes criativos', 'história do Brasil', 'animais curiosos'
];

const NEWS_SITES = [
  'https://www.google.com/search?q=noticias+do+dia',
  'https://news.google.com',
  'https://www.bbc.com',
  'https://en.wikipedia.org/wiki/Special:Random'
];

async function googleSearch(page, report) {
  const term = pick(SEARCH_TERMS);
  report.push(`Google: "${term}"`);
  if (!(await safeGoto(page, `https://www.google.com/search?q=${encodeURIComponent(term)}`))) return;
  await humanScroll(page, rand(2, 4));
  await delay(2000, 5000);

  const links = await page.$$('h3');
  if (links.length > 0) {
    const idx = rand(0, Math.min(links.length - 1, 3));
    try {
      await links[idx].click();
      await sleep(rand(3000, 8000));
      await humanScroll(page, rand(2, 5));
    } catch { /* navigation error */ }
  }
}

async function youtubeWatch(page, report) {
  const term = pick(SEARCH_TERMS);
  report.push(`YouTube: "${term}"`);
  if (!(await safeGoto(page, `https://www.youtube.com/results?search_query=${encodeURIComponent(term)}`))) return;
  await delay(2000, 4000);
  await humanScroll(page, rand(1, 3));

  const videos = await page.$$('ytd-video-renderer a#video-title, a#video-title');
  if (videos.length > 0) {
    const idx = rand(0, Math.min(videos.length - 1, 4));
    try {
      await videos[idx].click();
      const watchTime = rand(30000, 90000);
      report.push(`Assistindo ${Math.round(watchTime / 1000)}s`);
      await sleep(watchTime);
      await humanScroll(page, rand(1, 3));
    } catch { /* navigation error */ }
  }
}

async function readNews(page, report) {
  const site = pick(NEWS_SITES);
  report.push(`Notícias: ${new URL(site).hostname}`);
  if (!(await safeGoto(page, site))) return;
  await humanScroll(page, rand(3, 6));
  await delay(3000, 8000);

  const links = await page.$$('a');
  if (links.length > 5 && chance(60)) {
    const idx = rand(3, Math.min(links.length - 1, 20));
    try {
      await links[idx].click();
      await sleep(rand(5000, 15000));
      await humanScroll(page, rand(2, 5));
    } catch { /* navigation error */ }
  }
}

const ACTIVITIES = [googleSearch, youtubeWatch, readNews];

export default async function browse(page, plan, report) {
  const count = rand(2, 4);
  const shuffled = [...ACTIVITIES].sort(() => Math.random() - 0.5);
  for (let i = 0; i < count && i < shuffled.length; i++) {
    await shuffled[i](page, report);
    await delay(3000, 8000);
  }
}
