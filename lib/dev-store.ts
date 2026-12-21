import path from "node:path";

/**
 * Development-only JSON storage.
 *
 * The deployed app uses MongoDB. Local development usually has no
 * MONGODB_URI, so the admin screens need somewhere to persist settings and
 * the hero state between reloads. This file never runs in production.
 */
export function devStorageAvailable(): boolean {
  return process.env.NODE_ENV === "development";
}

function dataDir(): string {
  return path.join(process.cwd(), ".data");
}

function filePath(name: string): string {
  return path.join(dataDir(), name);
}

export async function readDevJson<T>(name: string, fallback: T): Promise<T> {
  if (!devStorageAvailable()) return fallback;
  try {
    const fs = await import("node:fs/promises");
    const raw = await fs.readFile(filePath(name), "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || error instanceof SyntaxError) return fallback;
    throw error;
  }
}

export async function writeDevJson(name: string, value: unknown): Promise<void> {
  if (!devStorageAvailable()) {
    throw new Error("Local JSON storage is only available in development");
  }
  const fs = await import("node:fs/promises");
  await fs.mkdir(dataDir(), { recursive: true });
  const target = filePath(name);
  const temporary = `${target}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fs.rename(temporary, target);
}
