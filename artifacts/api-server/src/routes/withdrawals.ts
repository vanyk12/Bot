import { Router } from "express";
import { db } from "@workspace/db";
import { withdrawalsTable } from "@workspace/db";
import { eq, desc, count } from "drizzle-orm";
import {
  ListWithdrawalsQueryParams,
  UpdateWithdrawalParams,
  UpdateWithdrawalBody,
} from "@workspace/api-zod";
import { requireAdmin } from "../middleware/auth";

const router = Router();

router.get("/withdrawals", requireAdmin, async (req, res) => {
  const parsed = ListWithdrawalsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid query params" });
    return;
  }
  const { status, page, limit } = parsed.data;
  const offset = ((page ?? 1) - 1) * (limit ?? 20);
  const lim = limit ?? 20;

  const [rows, totalResult] = await Promise.all([
    db
      .select()
      .from(withdrawalsTable)
      .$dynamic()
      .where(status ? eq(withdrawalsTable.status, status) : undefined)
      .orderBy(desc(withdrawalsTable.createdAt))
      .limit(lim)
      .offset(offset),
    db
      .select({ count: count() })
      .from(withdrawalsTable)
      .$dynamic()
      .where(status ? eq(withdrawalsTable.status, status) : undefined),
  ]);

  res.json({
    data: rows,
    total: Number(totalResult[0]?.count ?? 0),
    page: page ?? 1,
    limit: lim,
  });
});

router.patch("/withdrawals/:id", requireAdmin, async (req, res) => {
  const parsedParams = UpdateWithdrawalParams.safeParse(req.params);
  const parsedBody = UpdateWithdrawalBody.safeParse(req.body);
  if (!parsedParams.success || !parsedBody.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  const { id } = parsedParams.data;
  const { status, adminNote } = parsedBody.data;

  const [existing] = await db
    .select()
    .from(withdrawalsTable)
    .where(eq(withdrawalsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Withdrawal not found" });
    return;
  }

  const updateData: Partial<typeof withdrawalsTable.$inferInsert> = { status };
  if (adminNote !== undefined) updateData.adminNote = adminNote;

  const [updated] = await db
    .update(withdrawalsTable)
    .set(updateData)
    .where(eq(withdrawalsTable.id, id))
    .returning();

  res.json(updated);
});

export default router;
