import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  maskSecret,
} from "../lib/secret-crypto.ts";

// The module reads the secret from the environment on every call.
process.env.SETTINGS_SECRET = "test-settings-secret-for-round-trip";

test("encrypt/decrypt round-trips and keeps the stored wire format", async () => {
  const payload = await encryptSecret("gsk_live_example_key_123");
  assert.equal(isEncryptedSecret(payload), true);
  assert.equal(payload.v, 1);
  // v1 layout: separate base64 iv (12 bytes), tag (16 bytes), ciphertext.
  assert.equal(Buffer.from(payload.iv, "base64").length, 12);
  assert.equal(Buffer.from(payload.tag, "base64").length, 16);
  assert.notEqual(payload.data, "");

  const plain = await decryptSecret(payload);
  assert.equal(plain, "gsk_live_example_key_123");
});

test("ciphertext never contains the plaintext", async () => {
  const payload = await encryptSecret("super-secret-value");
  assert.equal(payload.data.includes("super-secret-value"), false);
});

test("a tampered tag fails decryption", async () => {
  const payload = await encryptSecret("tamper-me");
  const tag = Buffer.from(payload.tag, "base64");
  tag[0] ^= 0xff;
  await assert.rejects(() =>
    decryptSecret({ ...payload, tag: tag.toString("base64") }),
  );
});

test("maskSecret hides the middle of a key", () => {
  // Built at runtime so the literal never looks like a real credential.
  const groqKey = `gsk_${"A1b2C3d4".repeat(7)}7ysv`;
  const masked = maskSecret(groqKey);
  assert.equal(masked.startsWith("gsk_"), true);
  assert.equal(masked.includes("A1b2C3d4"), false);
  assert.equal(masked.endsWith("7ysv"), true);
  assert.equal(maskSecret("short"), "••••••••");
});
