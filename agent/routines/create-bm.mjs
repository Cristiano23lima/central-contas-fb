import { delay, rand, humanType, safeGoto, sleep } from '../human.mjs';

export default async function createBM(page, plan, report) {
  const name = plan.bm_name || plan.account_name || 'Business Manager';
  report.push(`Criando BM: ${name}`);

  if (!(await safeGoto(page, 'https://business.facebook.com/overview', 8000))) {
    report.push('Falha ao abrir business.facebook.com');
    return null;
  }

  await delay(3000, 6000);

  try {
    // look for "Create Account" or "Criar conta" button
    const found = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('button, a, [role="button"]')];
      const btn = btns.find(b =>
        /criar (conta|negócio)|create (account|business)|começar|get started/i.test(b.textContent)
      );
      if (btn) { btn.click(); return true; }
      return false;
    });

    if (!found) {
      report.push('Botão de criar BM não encontrado — talvez já tenha BM');
      return null;
    }

    await sleep(rand(3000, 6000));

    // fill business name
    const nameInput = await page.waitForSelector(
      'input[name="business_name"], input[placeholder*="nome"], input[aria-label*="business name"], input[aria-label*="nome"]',
      { timeout: 15000 }
    );
    if (nameInput) {
      await nameInput.click({ clickCount: 3 });
      await delay(300, 600);
      for (const ch of name) {
        await page.keyboard.type(ch, { delay: rand(50, 150) });
      }
      await delay(1000, 2000);
    }

    // fill email if there's a field for it
    if (plan.fb_email) {
      try {
        const emailInput = await page.waitForSelector(
          'input[type="email"], input[name="email"], input[placeholder*="email"]',
          { timeout: 5000 }
        );
        if (emailInput) {
          await emailInput.click({ clickCount: 3 });
          await delay(300, 600);
          for (const ch of plan.fb_email) {
            await page.keyboard.type(ch, { delay: rand(50, 150) });
          }
          await delay(1000, 2000);
        }
      } catch { /* no email field, ok */ }
    }

    // submit
    const submitted = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('button[type="submit"], button, [role="button"]')];
      const btn = btns.find(b => /enviar|submit|criar|create|continuar|continue|next|próximo/i.test(b.textContent));
      if (btn) { btn.click(); return true; }
      return false;
    });

    if (submitted) {
      report.push('BM submetido');
      await sleep(rand(5000, 10000));
      const url = page.url();
      if (url.includes('business.facebook.com')) {
        report.push(`BM URL: ${url}`);
        return url;
      }
    } else {
      report.push('Botão de submit do BM não encontrado');
    }
  } catch (e) {
    report.push(`Erro ao criar BM: ${e.message}`);
  }

  return null;
}
