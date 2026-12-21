import { delay, rand, pick, chance, humanScroll, humanClick, safeGoto, safeClick, sleep } from '../human.mjs';
import { visitLink } from '../navigation.mjs';

async function scrollFeed(page, report) {
  if (!(await safeGoto(page, 'https://www.facebook.com/', report, 'Feed do Facebook'))) return;
  await humanScroll(page, rand(4, 8));
}

async function likePosts(page, report) {
  const count = rand(3, 8);
  report.push(`Curtir ${count} posts`);
  const buttons = await page.$$('[aria-label="Like"], [aria-label="Curtir"], [aria-label="Me gusta"], [aria-label="J\'aime"], [aria-label="Mi piace"], [data-testid="UFI2ReactionLink"]');
  let liked = 0;
  for (const btn of buttons) {
    if (liked >= count) break;
    try {
      const pressed = await btn.evaluate(el => el.getAttribute('aria-pressed'));
      if (pressed === 'true') continue;
      await btn.click({ delay: rand(40, 120) });
      liked++;
      await delay(1500, 4000);
    } catch { continue; }
  }
}

async function joinGroups(page, report) {
  if (!(await safeGoto(page, 'https://www.facebook.com/groups/discover/', report, 'Explorar grupos'))) return;
  await humanScroll(page, rand(2, 5));
  const count = rand(1, 2);
  for (let i = 0; i < count; i++) {
    const joined = await safeClick(page, '[aria-label="Join group"], [aria-label="Participar do grupo"], [aria-label="Unirse al grupo"], [aria-label="Rejoindre le groupe"], [aria-label="Iscriviti al gruppo"]', 5000);
    if (joined) {
      report.push('Entrou em grupo');
      await delay(2000, 5000);
    }
  }
}

async function visitProfile(page, report) {
  await safeGoto(page, 'https://www.facebook.com/me', report, 'Perfil próprio');
  await humanScroll(page, rand(2, 4));
}

async function browseMarketplace(page, report) {
  if (!(await safeGoto(page, 'https://www.facebook.com/marketplace/', report, 'Marketplace'))) return;
  await humanScroll(page, rand(3, 6));
  const items = await page.$$('a[href*="/marketplace/item/"]');
  if (items.length > 0) {
    try {
      await visitLink(page, items[rand(0, Math.min(items.length - 1, 5))], report, 'Item do Marketplace');
      await sleep(rand(3000, 8000));
      await humanScroll(page, rand(1, 3));
    } catch { /* ok */ }
  }
}

async function watchReels(page, report) {
  if (!(await safeGoto(page, 'https://www.facebook.com/reel/', report, 'Reels'))) return;
  const count = rand(2, 4);
  for (let i = 0; i < count; i++) {
    await sleep(rand(5000, 15000));
    try { await page.keyboard.press('ArrowDown'); } catch { break; }
  }
}

export default async function facebook(page, plan, report) {
  if (!(await safeGoto(page, 'https://www.facebook.com/', report, 'Facebook'))) return;
  await delay(2000, 5000);

  const day = plan.day_current;

  // always scroll feed and like
  await scrollFeed(page, report);
  await delay(1000, 3000);
  await likePosts(page, report);

  if (day <= 2) {
    // conservative
    await visitProfile(page, report);
    if (chance(50)) await joinGroups(page, report);
  } else if (day <= 4) {
    // light interaction
    if (chance(60)) await browseMarketplace(page, report);
    if (chance(50)) await joinGroups(page, report);
    await visitProfile(page, report);
  } else {
    // full engagement
    if (chance(60)) await browseMarketplace(page, report);
    if (chance(50)) await watchReels(page, report);
    if (chance(40)) await joinGroups(page, report);
    await visitProfile(page, report);
  }
}
