import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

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

function encryptionKey(): Buffer {
  const secret = process.env.SETTINGS_SECRET || process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new EncryptionSecretMissingError();
  return createHash("sha256").update(secret).digest();
}

export function encryptSecret(plain: string): EncryptedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: encrypted.toString("base64"),
  };
}

export function decryptSecret(payload: EncryptedSecret): string {
  if (!payload || payload.v !== 1 || !payload.iv || !payload.tag || !payload.data) {
    throw new Error("Stored API key is not a valid encrypted value");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(payload.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.data, "base64")),
    decipher.final(),
  ]).toString("utf8");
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
