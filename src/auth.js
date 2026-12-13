// Confere o login feito pelo Cloudflare Access.
//
// O Access coloca um JWT assinado no header Cf-Access-Jwt-Assertion (e no cookie
// CF_Authorization). Aqui validamos a assinatura com as chaves públicas do seu time,
// o "aud" da aplicação, o emissor e a validade. Só depois disso o e-mail é aceito.

const CERTS_TTL_MS = 60 * 60 * 1000;
let certsCache = { team: '', keys: new Map(), fetchedAt: 0 };

export class ConfigError extends Error {}

function teamDomain(env) {
  return String(env.ACCESS_TEAM_DOMAIN || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function b64urlToBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodePart(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

async function loadKeys(team, force) {
  const fresh = certsCache.team === team && Date.now() - certsCache.fetchedAt < CERTS_TTL_MS;
  if (fresh && !force) return certsCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Não consegui buscar as chaves do Access (${res.status})`);
  const body = await res.json();
  const keys = new Map();
  for (const jwk of body.keys || []) {
    if (jwk.kty !== 'RSA' || !jwk.kid) continue;
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    keys.set(jwk.kid, key);
  }
  certsCache = { team, keys, fetchedAt: Date.now() };
  return keys;
}

function isLocalHost(url) {
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
}

/**
 * Devolve o e-mail do admin logado, ou null se o pedido não tem um login válido.
 * Lança ConfigError se o Worker estiver publicado sem a configuração do Access.
 */
export async function getUserEmail(request, env) {
  const url = new URL(request.url);

  // Login simulado para desenvolvimento: só vale em localhost e só se DEV_BYPASS_EMAIL
  // estiver definido (no arquivo .dev.vars, que não vai para o deploy).
  if (env.DEV_BYPASS_EMAIL && isLocalHost(url)) {
    return String(env.DEV_BYPASS_EMAIL).trim().toLowerCase();
  }

  const team = teamDomain(env);
  const aud = String(env.ACCESS_AUD || '').trim();
  if (!team || !aud) {
    throw new ConfigError('Cloudflare Access não configurado: defina ACCESS_TEAM_DOMAIN e ACCESS_AUD no wrangler.jsonc.');
  }

  const token = request.headers.get('Cf-Access-Jwt-Assertion') || readCookie(request, 'CF_Authorization');
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  let header, payload;
  try {
    header = decodePart(parts[0]);
    payload = decodePart(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;

  let keys = await loadKeys(team, false);
  let key = keys.get(header.kid);
  if (!key) {
    keys = await loadKeys(team, true); // as chaves do Access giram de tempos em tempos
    key = keys.get(header.kid);
  }
  if (!key) return null;

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  if (!valid) return null;

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > now + 60) return null;
  if (payload.iss !== `https://${team}`) return null;
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return null;

  // Tokens de serviço não têm e-mail: aqui só entram pessoas.
  const email = String(payload.email || '').trim().toLowerCase();
  if (!email) return null;

  const allow = String(env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (allow.length && !allow.includes(email)) return null;

  return email;
}

// Só para os testes automatizados.
export function _resetCertsCache() {
  certsCache = { team: '', keys: new Map(), fetchedAt: 0 };
}
