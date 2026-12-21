// Criptografia das senhas guardadas no banco: AES-256-GCM.
// A chave vem do secret ENCRYPTION_KEY (32 bytes em base64) e nunca fica no banco.
// Formato salvo: "v1:<iv base64>:<texto cifrado base64>".
// O nome do campo entra como dado autenticado, então uma senha não pode ser
// copiada de um campo para outro no banco sem quebrar a decifragem.

let keyCache = { raw: '', key: null };

function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getKeys(env) {
  const raw = String(env.ENCRYPTION_KEY || '').trim();
  if (!raw) throw new Error('ENCRYPTION_KEY não configurada. Rode: npx wrangler secret put ENCRYPTION_KEY');
  if (keyCache.raw === raw && keyCache.key) return keyCache;
  let bytes;
  try {
    bytes = b64ToBytes(raw);
  } catch {
    throw new Error('ENCRYPTION_KEY inválida: use 32 bytes em base64 (npm run gen:key).');
  }
  if (bytes.length !== 32) throw new Error('ENCRYPTION_KEY inválida: precisa ter 32 bytes (npm run gen:key).');
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  keyCache = { raw, key };
  return keyCache;
}

export async function encryptSecret(env, plain, field) {
  const {key} = await getKeys(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(field) },
    key,
    new TextEncoder().encode(plain)
  );
  return 'v1:' + bytesToB64(iv) + ':' + bytesToB64(new Uint8Array(ct));
}

export async function decryptSecret(env, stored, field) {
  const [version, ivB64, ctB64] = String(stored).split(':');
  if (version !== 'v1' || !ivB64 || !ctB64) throw new Error('Formato de senha desconhecido');
  const {key} = await getKeys(env);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(ivB64), additionalData: new TextEncoder().encode(field) },
    key,
    b64ToBytes(ctB64)
  );
  return new TextDecoder().decode(plain);
}

// Separe o índice de igualdade da chave AES. Não grave hashes de IPs que possam ser
// enumerados por alguém com acesso somente ao banco.
export async function proxyIndexKey(env, endpoint) {
  const cache = await getKeys(env);
  const encoder = new TextEncoder();
  if (!cache.proxyKey) {
    const secret = await crypto.subtle.importKey('raw', b64ToBytes(cache.raw), 'HKDF', false, ['deriveKey']);
    cache.proxyKey = await crypto.subtle.deriveKey({
      name:'HKDF', hash:'SHA-256', salt:new Uint8Array(32), info:encoder.encode('central-contas/proxy-index/v1')
    },secret,{name:'HMAC',hash:'SHA-256',length:256},false,['sign']);
  }
  const signature = await crypto.subtle.sign('HMAC',cache.proxyKey,encoder.encode(endpoint));
  return bytesToB64(new Uint8Array(signature));
}
