export type EncryptedSecret = {
  v: 1;
  iv: string;
  tag: string;
  data: string;
};

export class EncryptionSecretMissingError extends Error {
  constructor() {
    super(
      "SETTINGS_SECRET (or ADMIN_SESSION_SECRET) is not configured, so API keys cannot be stored safely.",
    );
    this.name = "EncryptionSecretMissingError";
  }
}

export function hasEncryptionSecret(): boolean {
  return Boolean(process.env.SETTINGS_SECRET || process.env.ADMIN_SESSION_SECRET);
}

// AES-256-GCM through WebCrypto. node:crypto's createCipheriv is only a
// throwing stub in the Cloudflare Workers runtime (unenv), while
// crypto.subtle runs everywhere, so the same code path works in dev and
// production. The wire format (iv || separate 16-byte tag || ciphertext,
// all base64, key = SHA-256 of the secret) is unchanged, so values
// encrypted before this rewrite still decrypt.
async function importKey(): Promise<CryptoKey> {
  const secret = process.env.SETTINGS_SECRET || process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new EncryptionSecretMissingError();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function encryptSecret(plain: string): Promise<EncryptedSecret> {
  const key = await importKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // WebCrypto appends the 16-byte auth tag to the ciphertext; store it
  // separately to match the existing format.
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(plain),
    ),
  );
  const tag = sealed.slice(sealed.length - 16);
  const data = sealed.slice(0, sealed.length - 16);
  return {
    v: 1,
    iv: toBase64(iv),
    tag: toBase64(tag),
    data: toBase64(data),
  };
}

export async function decryptSecret(payload: EncryptedSecret): Promise<string> {
  if (!payload || payload.v !== 1 || !payload.iv || !payload.tag || !payload.data) {
    throw new Error("Stored API key is not a valid encrypted value");
  }
  const key = await importKey();
  const data = fromBase64(payload.data);
  const tag = fromBase64(payload.tag);
  const sealed = new Uint8Array(data.length + tag.length);
  sealed.set(data, 0);
  sealed.set(tag, data.length);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(payload.iv) },
    key,
    sealed,
  );
  return new TextDecoder().decode(plain);
}

export function isEncryptedSecret(value: unknown): value is EncryptedSecret {
  if (!value || typeof value !== "object") return false;
  const secret = value as Partial<EncryptedSecret>;
  return (
    secret.v === 1 &&
    typeof secret.iv === "string" &&
    typeof secret.tag === "string" &&
    typeof secret.data === "string"
  );
}

export function maskSecret(plain: string | undefined): string {
  if (!plain) return "";
  const trimmed = plain.trim();
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}
