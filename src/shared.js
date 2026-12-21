import { STATUS } from '../public/statuses.js';

export const STATUSES = STATUS.map(s => s.key);

// Domínio do link do fornecedor, usado para agrupar a análise.
// "https://www.loja.com/pedido/1" -> "loja.com"
export function supplierFromUrl(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  return u
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .split(/[/?#]/)[0]
    .toLowerCase()
    .replace(/^www\./, '');
}
