import { Router } from "express";
import { db } from "@workspace/db";
import { transactionsTable } from "@workspace/db";
import { eq, desc, count } from "drizzle-orm";
import { ListTransactionsQueryParams } from "@workspace/api-zod";
import { requireAdmin } from "../middleware/auth";

const router = Router();

router.get("/transactions", requireAdmin, async (req, res) => {
  const parsed = ListTransactionsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid query params" });
    return;
  }
  const { vkId, type, page, limit } = parsed.data;
  const offset = ((page ?? 1) - 1) * (limit ?? 50);
  const lim = limit ?? 50;

  const query = db.select().from(transactionsTable);
  const countQuery = db.select({ count: count() }).from(transactionsTable);

  const conditions = [];
  if (vkId) conditions.push(eq(transactionsTable.vkId, vkId));
  if (type) conditions.push(eq(transactionsTable.type, type));

  const [rows, totalResult] = await Promise.all([
    db
      .select()
      .from(transactionsTable)
      .$dynamic()
      .where(conditions.length ? conditions[0] : undefined)
      .orderBy(desc(transactionsTable.createdAt))
      .limit(lim)
      .offset(offset),
    db
      .select({ count: count() })
      .from(transactionsTable)
      .$dynamic()
      .where(conditions.length ? conditions[0] : undefined),
  ]);

  res.json({
    data: rows,
    total: Number(totalResult[0]?.count ?? 0),
    page: page ?? 1,
    limit: lim,
  });
});

export default router;
