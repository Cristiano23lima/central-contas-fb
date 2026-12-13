import { delay, rand, humanType, humanClick, safeGoto, sleep, humanScroll } from '../human.mjs';

export default async function createPage(page, plan, report) {
  const name = plan.page_name;
  const category = plan.page_category || 'Empresa local';
  if (!name) {
    report.push('SKIP: sem nome de página');
    return null;
  }

  report.push(`Criando página: ${name} (${category})`);
  if (!(await safeGoto(page, 'https://www.facebook.com/pages/creation/', 5000))) {
    report.push('Falha ao abrir páginas/creation');
    return null;
  }

  await delay(3000, 6000);

  // fill page name
  try {
    const nameInput = await page.waitForSelector('input[name="page_name"], input[placeholder*="nome"], input[aria-label*="nome"]', { timeout: 15000 });
    if (nameInput) {
      await nameInput.click({ clickCount: 3 });
      await delay(300, 600);
      for (const ch of name) {
        await page.keyboard.type(ch, { delay: rand(50, 150) });
      }
      await delay(1000, 2000);
    }
  } catch (e) {
    report.push(`Erro ao preencher nome: ${e.message}`);
    return null;
  }

  // fill category
  try {
    const catInput = await page.waitForSelector('input[placeholder*="categoria"], input[aria-label*="categoria"], input[name="category"]', { timeout: 10000 });
    if (catInput) {
      await catInput.click({ clickCount: 3 });
      await delay(300, 600);
      for (const ch of category) {
        await page.keyboard.type(ch, { delay: rand(50, 150) });
      }
      await delay(2000, 4000);
      // select first suggestion
      await page.keyboard.press('ArrowDown');
      await delay(300, 600);
      await page.keyboard.press('Enter');
      await delay(1000, 2000);
    }
  } catch (e) {
    report.push(`Erro ao preencher categoria: ${e.message}`);
  }

  // click create button
  try {
    const created = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('button, [role="button"]')];
      const btn = btns.find(b => /criar p[aá]gina|create page/i.test(b.textContent));
      if (btn) { btn.click(); return true; }
      return false;
    });
    if (created) {
      report.push('Clicou em criar');
      await sleep(rand(5000, 10000));
      const url = page.url();
      if (url.includes('facebook.com') && !url.includes('creation')) {
        report.push(`Página criada: ${url}`);
        return url;
      }
    } else {
      report.push('Botão de criar não encontrado');
    }
  } catch (e) {
    report.push(`Erro ao criar: ${e.message}`);
  }

  return null;
}
