import { Router } from "express";
import { db } from "@workspace/db";
import { promocodesTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { CreatePromocodeBody, DeletePromocodeParams } from "@workspace/api-zod";
import { requireAdmin } from "../middleware/auth";

const router = Router();

router.get("/promocodes", requireAdmin, async (req, res) => {
  const rows = await db
    .select()
    .from(promocodesTable)
    .orderBy(desc(promocodesTable.createdAt));
  res.json(rows);
});

router.post("/promocodes", requireAdmin, async (req, res) => {
  const parsed = CreatePromocodeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  const { code, reward, multiplier, maxUses } = parsed.data;

  const [created] = await db
    .insert(promocodesTable)
    .values({ code, reward, multiplier, maxUses })
    .returning();
  res.status(201).json(created);
});

router.delete("/promocodes/:id", requireAdmin, async (req, res) => {
  const parsed = DeletePromocodeParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid params" });
    return;
  }
  const { id } = parsed.data;

  const [existing] = await db.select().from(promocodesTable).where(eq(promocodesTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Promocode not found" });
    return;
  }

  await db.delete(promocodesTable).where(eq(promocodesTable.id, id));
  res.status(204).send();
});

export default router;
