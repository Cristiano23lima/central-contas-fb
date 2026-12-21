// Leave space for metadata within the 192 KiB session request. Always prefer
// navigation records over the single optional screenshot.
const budget = 176 * 1024;

export function createReport() {
  const events = [];
  let captured = false;
  function add(event, image) {
    if (!captured && image && image.length <= 32000) {
      event.image = image;
      captured = true;
    }
    events.push(event);
  }
  return {
    get length() { return events.length; },
    get hasCapture() { return captured; },
    push(message, status, image) {
      add({ at: Date.now(), message, status }, image);
    },
    visit(message, status, visit, image) {
      add({ at: Date.now(), message, status, visit }, image);
    },
    serialize() {
      if (Buffer.byteLength(JSON.stringify(events)) <= budget) return events;
      let remaining = budget - 256;
      const rows = [];
      for (const { image, ...event } of events) {
        remaining -= Buffer.byteLength(JSON.stringify(event)) + 1;
        if (remaining < 0) {
          rows.push({ message: 'Limite atingido. Histórico parcial.', status: 'unverified' });
          break;
        }
        rows.push(event);
      }
      return rows;
    }
  };
}

// Match short, visible notices only. Ignore pre-existing notices and feed content.
export function findPublicationNotice(previous = []) {
  if (!/(^|\.)facebook\.com$/i.test(location.hostname)) return null;
  const notice = /^(?:sua publicação foi publicada|publicação publicada|publicação feita|your post (?:has been published|was published|is now live|was shared)|post published|não foi possível publicar(?: sua publicação)?|we couldn't publish your post)[.!]?(?: (?:ver publicação|view post))?$/i;
  for (const el of document.querySelectorAll('[role="alert"],[role="status"]')) {
    const rect = el.getBoundingClientRect();
    const text = el.innerText?.trim().replace(/\s+/g, ' ');
    if (rect.width > 0 && rect.height > 0 && rect.width <= 600 && rect.height <= 160 &&
      rect.y >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth &&
      !el.querySelector('img,video,input,textarea,[contenteditable=true]') &&
      notice.test(text) && !previous.includes(text) && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      return { el, text };
    }
  }
  return null;
}

export async function recordPublication(page, report, previous) {
  let handle;
  try {
    handle = await page.waitForFunction(findPublicationNotice, { timeout: 3500, polling: 150 }, previous);
    const text = await handle.evaluate(data => data.text);
    const status = /^(não|we couldn't)/i.test(text) ? 'error' : 'confirmed';
    if (report.hasCapture) return report.push(text, status);
    let image;
    try {
      const el = await handle.getProperty('el');
      try {
        const data = await el.asElement().screenshot({ type: 'jpeg', quality: 65, encoding: 'base64', scrollIntoView: false });
        if (data.length <= 32000 && await el.evaluate(node => node.innerText.trim().replace(/\s+/g, ' ') === text)) image = data;
      } finally {
        await el.dispose();
      }
    } catch { /* A disappearing notification must not invalidate the session. */ }
    report.push(text, status, image);
  } catch {
    report.push('Publicação sem resposta explícita do Facebook', 'unverified');
  } finally {
    await handle?.dispose().catch(() => {});
  }
}
