export const rand = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const chance = (pct) => Math.random() * 100 < pct;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const delay = (min = 1500, max = 5000) => sleep(rand(min, max));

export async function humanType(page, selector, text) {
  const el = await page.waitForSelector(selector, { timeout: 10000 });
  await el.click({ delay: rand(80, 200) });
  for (const ch of text) {
    await page.keyboard.type(ch, { delay: rand(40, 180) });
    if (chance(15)) await sleep(rand(200, 600));
  }
}

export async function humanClick(page, selector) {
  const el = await page.waitForSelector(selector, { timeout: 10000 });
  const box = await el.boundingBox();
  if (box) {
    const x = box.x + box.width * (0.3 + Math.random() * 0.4);
    const y = box.y + box.height * (0.3 + Math.random() * 0.4);
    await page.mouse.move(x, y, { steps: rand(5, 15) });
    await sleep(rand(50, 200));
  }
  await el.click({ delay: rand(40, 120) });
}

export async function humanScroll(page, times = null) {
  const n = times || rand(3, 8);
  for (let i = 0; i < n; i++) {
    const dist = rand(200, 600);
    await page.evaluate((d) => window.scrollBy({ top: d, behavior: 'smooth' }), dist);
    await sleep(rand(1500, 4000));
    if (chance(20)) {
      await page.evaluate((d) => window.scrollBy({ top: -d, behavior: 'smooth' }), rand(50, 150));
      await sleep(rand(800, 2000));
    }
  }
}

export async function safeClick(page, selector, timeout = 5000) {
  try {
    const el = await page.waitForSelector(selector, { timeout });
    if (el) { await el.click({ delay: rand(40, 120) }); return true; }
  } catch { /* element not found */ }
  return false;
}

export async function safeGoto(page, url, waitMs = null) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sleep(waitMs || rand(2000, 5000));
    return true;
  } catch (e) {
    console.warn(`Navigation failed: ${url}`, e.message);
    return false;
  }
}
