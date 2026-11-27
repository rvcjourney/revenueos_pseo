import crypto from 'node:crypto';

// AES-256-GCM, Node's own built-in crypto — no new dependency (CLAUDE.md
// §10's minimal-dependency rule). Used ONLY for encrypting third-party
// publishing credentials (e.g. a user-supplied GitHub PAT, CLAUDE.md §16)
// before they're stored in lpb_pseo_publish_targets.encrypted_credentials —
// never for anything already covered by Supabase's own service_role access
// control. GCM is an AUTHENTICATED mode (a tampered ciphertext fails to
// decrypt rather than silently returning garbage), which is why this is
// preferred over a plain (unauthenticated) AES-CBC.
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96-bit — the standard/recommended nonce size for GCM
const AUTH_TAG_LENGTH = 16;

// The key comes ONLY from the server's own environment
// (CREDENTIALS_ENCRYPTION_KEY, CLAUDE.md §4) — deliberately never stored in
// Supabase alongside the ciphertext it protects; a leaked database dump
// alone can never decrypt anything. Accepts either a 64-char hex string or a
// standard base64 string, either of which must decode to exactly 32 bytes
// (256 bits) — generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
// Deliberately NOT added to env.js's required-vars list (CLAUDE.md §4's
// "never delete or modify server/.env" rule means this codebase can't add a
// new required var to that file itself) — instead this throws a clear,
// specific error the FIRST time a caller actually tries to encrypt/decrypt
// something, so a missing key fails loudly at the moment it matters rather
// than silently letting a credential be stored in plaintext.
function getKey() {
  const raw = process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      'CREDENTIALS_ENCRYPTION_KEY is not set — cannot encrypt/store publishing credentials. ' +
        'Add a 32-byte key (hex or base64) to server/.env. Generate one with: ' +
        `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
    );
  }
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('CREDENTIALS_ENCRYPTION_KEY must decode to exactly 32 bytes (a 64-char hex string, or base64 of 32 bytes).');
  }
  return key;
}

// Returns one opaque base64 string — iv (12 bytes) + authTag (16 bytes) +
// ciphertext, concatenated — so the DB column stores a single value with
// nothing else needed to decrypt it back (the key itself never travels with
// it, by design).
export function encryptCredential(plaintext) {
  const key = getKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]).toString('base64');
}

export function decryptCredential(payload) {
  // A connection row with no stored credential (e.g. saved without a token)
  // would otherwise fail deep in Buffer.from() with "Received null".
  if (typeof payload !== 'string' || !payload) throw new Error('No saved credentials for this publishing connection — reconnect it in Publishing settings');
  const key = getKey();
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, IV_LENGTH);
  const authTag = buf.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = buf.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

// True if a working key is configured — lets a route check up front and
// return a clear 500 ("server not configured for credential storage")
// instead of letting encryptCredential() throw mid-handler.
export function hasEncryptionKey() {
  try {
    getKey();
    return true;
  } catch {
    return false;
  }
}
