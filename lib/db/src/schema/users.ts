import { pgTable, text, serial, integer, boolean, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  vkId: text("vk_id").notNull().unique(),
  nickname: text("nickname"),
  balance: integer("balance").notNull().default(0),
  gamesPlayed: integer("games_played").notNull().default(0),
  totalWon: integer("total_won").notNull().default(0),
  totalLost: integer("total_lost").notNull().default(0),
  biggestBet: integer("biggest_bet").notNull().default(0),
  biggestWin: integer("biggest_win").notNull().default(0),
  isBanned: boolean("is_banned").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertUserSchema = createInsertSchema(usersTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
