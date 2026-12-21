import { delay, rand, sleep } from '../human.mjs';
import { visitPage } from '../navigation.mjs';

// Estar em business.facebook.com não comprova nada. Só o ID numérico do
// Business Manager na URL final confirma a criação.
export function businessId(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.origin !== 'https://business.facebook.com' || url.username || url.password) return null;
  const ids = url.searchParams.getAll('business_id');
  return ids.length === 1 && /^[1-9]\d{4,19}$/.test(ids[0]) ? ids[0] : null;
}

export default async function createBM(page, plan, report) {
  // Um envio anterior, mesmo sem confirmação, pode ter criado o BM.
  if (plan.bm_attempted === true) {
    report.push('O BM já foi solicitado em uma sessão anterior deste plano. Confira o Business Manager no Dolphin antes de criar outro.', 'unverified');
    return null;
  }
  const name = plan.bm_name || plan.account_name || 'Business Manager';
  report.push(`Criando BM: ${name}`);

  if (!(await visitPage(page, 'https://business.facebook.com/overview', report, 'Visão geral do BM', 8000))) {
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
      report.push('BM submetido', 'attempt');
      await sleep(rand(5000, 10000));
      const url = page.url();
      if (businessId(url)) {
        report.push(`BM URL: ${url}`);
        return url;
      }
      report.push('BM enviado sem confirmação do ID. Confira o Business Manager no Dolphin antes de tentar de novo.', 'unverified');
    } else {
      report.push('Botão de submit do BM não encontrado');
    }
  } catch (e) {
    report.push(`Erro ao criar BM: ${e.message}`);
  }

  return null;
}
