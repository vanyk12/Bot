import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, transactionsTable, withdrawalsTable } from "@workspace/db";
import { eq, count, sum, sql } from "drizzle-orm";
import { requireAdmin } from "../middleware/auth";

const router = Router();

router.get("/stats/casino", requireAdmin, async (req, res) => {
  const [
    totalUsersResult,
    activeUsersResult,
    totalGamesResult,
    turnoverResult,
    withdrawalsTotal,
    withdrawalsPending,
  ] = await Promise.all([
    db.select({ count: count() }).from(usersTable),
    db
      .select({ count: count() })
      .from(usersTable)
      .where(sql`${usersTable.gamesPlayed} > 0`),
    db
      .select({ total: sum(usersTable.gamesPlayed) })
      .from(usersTable),
    db
      .select({ total: sum(transactionsTable.amount) })
      .from(transactionsTable)
      .where(eq(transactionsTable.type, "casino_bet")),
    db
      .select({ total: sum(withdrawalsTable.amount) })
      .from(withdrawalsTable)
      .where(eq(withdrawalsTable.status, "approved")),
    db
      .select({ count: count() })
      .from(withdrawalsTable)
      .where(eq(withdrawalsTable.status, "pending")),
  ]);

  res.json({
    totalUsers: Number(totalUsersResult[0]?.count ?? 0),
    activeUsers: Number(activeUsersResult[0]?.count ?? 0),
    totalGames: Number(totalGamesResult[0]?.total ?? 0),
    totalTurnover: Number(turnoverResult[0]?.total ?? 0),
    totalWithdrawals: Number(withdrawalsTotal[0]?.total ?? 0),
    pendingWithdrawals: Number(withdrawalsPending[0]?.count ?? 0),
  });
});

export default router;
