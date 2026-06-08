import { pgTable, text, serial, integer, real, boolean, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const promocodesTable = pgTable("promocodes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  reward: integer("reward").notNull().default(0),
  multiplier: real("multiplier"),
  maxUses: integer("max_uses"),
  usedCount: integer("used_count").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const promocodeUsersTable = pgTable("promocode_users", {
  id: serial("id").primaryKey(),
  promocodeId: integer("promocode_id").notNull(),
  vkId: text("vk_id").notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertPromocodeSchema = createInsertSchema(promocodesTable).omit({ id: true, createdAt: true, usedCount: true });
export type InsertPromocode = z.infer<typeof insertPromocodeSchema>;
export type Promocode = typeof promocodesTable.$inferSelect;
