import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { createClient } from "@libsql/client";
import { InsertUser, users } from "../drizzle/schema";
import { ENV } from "./_core/env";
import path from "path";

// Always use local SQLite file — ignore MySQL DATABASE_URL if set
const DB_PATH = `file:${path.join(process.cwd(), "playout.db")}`;

let _db: ReturnType<typeof drizzle> | null = null;

export function getDb() {
  if (!_db) {
    try {
      const client = createClient({ url: DB_PATH });
      // WAL keeps reads working while FFmpeg stats are written every second, and
      // busy_timeout makes a second writer wait for the lock instead of failing
      // the whole query (the UI showed those failures as "failed to update").
      void client.execute("PRAGMA journal_mode=WAL").catch(() => {});
      void client.execute("PRAGMA busy_timeout=5000").catch(() => {});
      _db = drizzle(client);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const now = new Date().toISOString();
    const values: InsertUser = {
      openId: user.openId,
      name: user.name ?? null,
      email: user.email ?? null,
      loginMethod: user.loginMethod ?? null,
      role: user.role ?? (user.openId === ENV.ownerOpenId ? "admin" : "user"),
      lastSignedIn: user.lastSignedIn ?? now,
      createdAt: now,
      updatedAt: now,
    };

    // Try insert first, then update on conflict
    const existing = await db.select().from(users).where(eq(users.openId, user.openId)).limit(1);
    if (existing.length > 0) {
      await db.update(users).set({
        name: values.name,
        email: values.email,
        loginMethod: values.loginMethod,
        lastSignedIn: now,
        updatedAt: now,
      }).where(eq(users.openId, user.openId));
    } else {
      await db.insert(users).values(values);
    }
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}
