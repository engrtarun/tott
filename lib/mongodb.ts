import { MongoClient, MongoClientOptions } from "mongodb";

const options: MongoClientOptions = {};

// Cache the connection on globalThis so hot reloads (dev) and warm Worker
// isolates (production) reuse the same client instead of opening a new
// connection on every request.
const globalForMongo = globalThis as typeof globalThis & {
  _tottMongoClientPromise?: Promise<MongoClient>;
};

/**
 * Lazily connect to MongoDB.
 *
 * The old module threw at import time when MONGODB_URI was missing, which
 * broke `next build` and made every page that imported this file crash before
 * its own try/catch could run. Connecting on first use keeps the site up (the
 * static catalog still works) and gives a clear error only when a DB feature
 * is actually used.
 */
export async function getMongoClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('Invalid/Missing environment variable: "MONGODB_URI"');
  }

  if (!globalForMongo._tottMongoClientPromise) {
    globalForMongo._tottMongoClientPromise = new MongoClient(uri, options).connect();
  }

  return globalForMongo._tottMongoClientPromise;
}
