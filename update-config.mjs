import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { streamConfigs } from "./drizzle/schema.ts";
import { eq } from "drizzle-orm";

const client = createClient({ url: "file:./playout.db" });
const db = drizzle(client);

try {
  const result = await db
    .update(streamConfigs)
    .set({ outputIp: "192.168.0.100" })
    .where(eq(streamConfigs.channelId, 1));
  
  console.log("Updated successfully");
  
  const check = await db
    .select()
    .from(streamConfigs)
    .where(eq(streamConfigs.channelId, 1));
  
  console.log("Current config:", check[0]);
} catch (e) {
  console.error("Error:", e.message);
  process.exit(1);
}
