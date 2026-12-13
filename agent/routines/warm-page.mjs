import { delay, rand, pick, chance, humanScroll, humanType, safeGoto, sleep } from '../human.mjs';

const POST_TEMPLATES = {
  'Restaurante': [
    'Novo prato especial do dia! Venha conferir!',
    'Nossa equipe preparou algo especial para você hoje.',
    'Atendemos com carinho e sabor. Visite-nos!',
    'Promoção do dia: peça o combo e ganhe sobremesa!'
  ],
  'Loja Online': [
    'Novidades na loja! Confira nossos lançamentos.',
    'Frete grátis para compras acima de R$99!',
    'Produtos selecionados com desconto especial.',
    'Qualidade e preço justo. Aproveite!'
  ],
  'Serviço': [
    'Estamos prontos para te ajudar! Agende agora.',
    'Profissionais qualificados à sua disposição.',
    'Atendimento personalizado para cada cliente.',
    'Consulte nossos planos e pacotes.'
  ],
  'default': [
    'Novidades por aqui! Fique ligado.',
    'Obrigado pelo apoio de todos vocês!',
    'Em breve teremos grandes novidades!',
    'Acompanhe nossa página para não perder nada!'
  ]
};

async function makePost(page, plan, report) {
  const category = plan.page_category || 'default';
  const templates = POST_TEMPLATES[category] || POST_TEMPLATES['default'];
  const text = pick(templates);

  report.push(`Post: "${text.slice(0, 40)}..."`);

  // navigate to page
  const pageUrl = plan.page_url || 'https://www.facebook.com/me';
  if (!(await safeGoto(page, pageUrl))) return;
  await delay(2000, 5000);

  // find the post composer
  try {
    const composer = await page.waitForSelector(
      '[aria-label="Create a post"], [aria-label="Criar uma publicação"], [role="textbox"][contenteditable="true"]',
      { timeout: 10000 }
    );
    if (composer) {
      await composer.click();
      await delay(1000, 3000);

      const textbox = await page.waitForSelector('[role="textbox"][contenteditable="true"]', { timeout: 10000 });
      if (textbox) {
        await textbox.click();
        await delay(500, 1000);
        for (const ch of text) {
          await page.keyboard.type(ch, { delay: rand(40, 150) });
          if (chance(10)) await sleep(rand(200, 800));
        }
        await delay(2000, 4000);

        // click post button
        const posted = await page.evaluate(() => {
          const btns = [...document.querySelectorAll('button, [role="button"]')];
          const btn = btns.find(b => /^(publicar|post|postar)$/i.test(b.textContent.trim()));
          if (btn) { btn.click(); return true; }
          return false;
        });
        if (posted) {
          report.push('Post publicado');
          await sleep(rand(3000, 6000));
        } else {
          report.push('Botão de publicar não encontrado');
        }
      }
    }
  } catch (e) {
    report.push(`Erro no post: ${e.message}`);
  }
}

export default async function warmPage(page, plan, report) {
  // make 1 post per session
  await makePost(page, plan, report);
  await delay(3000, 8000);

  // browse the page
  await humanScroll(page, rand(2, 4));

  // interact with similar pages
  if (chance(50)) {
    report.push('Explorando páginas similares');
    if (await safeGoto(page, 'https://www.facebook.com/pages/?category=your_pages')) {
      await humanScroll(page, rand(2, 4));
    }
  }
}
