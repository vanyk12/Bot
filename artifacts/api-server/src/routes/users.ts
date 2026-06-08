import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, transactionsTable } from "@workspace/db";
import { eq, ilike, or, desc, count, sql } from "drizzle-orm";
import {
  ListUsersQueryParams,
  GetUserParams,
  AdjustUserBalanceParams,
  AdjustUserBalanceBody,
} from "@workspace/api-zod";
import { requireAdmin } from "../middleware/auth";

const router = Router();

router.get("/users", requireAdmin, async (req, res) => {
  const parsed = ListUsersQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid query params" });
    return;
  }
  const { page, limit, search } = parsed.data;
  const offset = ((page ?? 1) - 1) * (limit ?? 20);
  const lim = limit ?? 20;

  const where = search
    ? or(ilike(usersTable.vkId, `%${search}%`), ilike(usersTable.nickname ?? usersTable.vkId, `%${search}%`))
    : undefined;

  const [rows, totalResult] = await Promise.all([
    db
      .select()
      .from(usersTable)
      .where(where)
      .orderBy(desc(usersTable.createdAt))
      .limit(lim)
      .offset(offset),
    db
      .select({ count: count() })
      .from(usersTable)
      .where(where),
  ]);

  res.json({
    data: rows,
    total: Number(totalResult[0]?.count ?? 0),
    page: page ?? 1,
    limit: lim,
  });
});

router.get("/users/:vkId", requireAdmin, async (req, res) => {
  const parsed = GetUserParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid params" });
    return;
  }
  const { vkId } = parsed.data;

  const [user] = await db.select().from(usersTable).where(eq(usersTable.vkId, vkId));
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json(user);
});

router.patch("/users/:vkId/balance", requireAdmin, async (req, res) => {
  const parsedParams = AdjustUserBalanceParams.safeParse(req.params);
  const parsedBody = AdjustUserBalanceBody.safeParse(req.body);
  if (!parsedParams.success || !parsedBody.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  const { vkId } = parsedParams.data;
  const { amount, reason } = parsedBody.data;

  const [user] = await db.select().from(usersTable).where(eq(usersTable.vkId, vkId));
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const newBalance = user.balance + amount;
  const [updated] = await db
    .update(usersTable)
    .set({ balance: newBalance })
    .where(eq(usersTable.vkId, vkId))
    .returning();

  await db.insert(transactionsTable).values({
    vkId,
    type: "admin_adjust",
    amount,
    description: reason,
  });

  res.json(updated);
});

export default router;
