import { Router } from "express";
import { db } from "@workspace/db";
import { shopItemsTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import {
  CreateShopItemBody,
  UpdateShopItemParams,
  UpdateShopItemBody,
  DeleteShopItemParams,
} from "@workspace/api-zod";
import { requireAdmin } from "../middleware/auth";

const router = Router();

router.get("/shop", requireAdmin, async (req, res) => {
  const rows = await db
    .select()
    .from(shopItemsTable)
    .orderBy(desc(shopItemsTable.createdAt));
  res.json(rows);
});

router.post("/shop", requireAdmin, async (req, res) => {
  const parsed = CreateShopItemBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  const { name, description, price, stickerPackId } = parsed.data;
  const [created] = await db
    .insert(shopItemsTable)
    .values({ name, description: description ?? "", price, stickerPackId })
    .returning();
  res.status(201).json(created);
});

router.patch("/shop/:id", requireAdmin, async (req, res) => {
  const parsedParams = UpdateShopItemParams.safeParse(req.params);
  const parsedBody = UpdateShopItemBody.safeParse(req.body);
  if (!parsedParams.success || !parsedBody.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  const { id } = parsedParams.data;
  const { name, description, price, stickerPackId, isAvailable } = parsedBody.data;

  const [existing] = await db.select().from(shopItemsTable).where(eq(shopItemsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Shop item not found" });
    return;
  }

  const updateData: Partial<typeof shopItemsTable.$inferInsert> = {};
  if (name !== undefined) updateData.name = name;
  if (description !== undefined) updateData.description = description;
  if (price !== undefined) updateData.price = price;
  if (stickerPackId !== undefined) updateData.stickerPackId = stickerPackId;
  if (isAvailable !== undefined) updateData.isAvailable = isAvailable;

  const [updated] = await db
    .update(shopItemsTable)
    .set(updateData)
    .where(eq(shopItemsTable.id, id))
    .returning();
  res.json(updated);
});

router.delete("/shop/:id", requireAdmin, async (req, res) => {
  const parsed = DeleteShopItemParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid params" });
    return;
  }
  const { id } = parsed.data;

  const [existing] = await db.select().from(shopItemsTable).where(eq(shopItemsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Shop item not found" });
    return;
  }

  await db.delete(shopItemsTable).where(eq(shopItemsTable.id, id));
  res.status(204).send();
});

export default router;
