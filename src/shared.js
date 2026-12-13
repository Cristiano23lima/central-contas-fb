export const STATUSES = ['config', 'aquecendo', 'pronta', 'anunciando', 'bloqueada', 'inativa'];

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
