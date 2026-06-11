import { Router } from "express";
import { db } from "@workspace/db";
import {
  usersTable,
  transactionsTable,
  shopItemsTable,
  purchasesTable,
  promocodesTable,
  promocodeUsersTable,
  withdrawalsTable,
} from "@workspace/db";
import { eq, and, desc, count, sum, sql } from "drizzle-orm";

const router = Router();

const VK_CONFIRMATION_CODE = process.env["VK_CONFIRMATION_CODE"] ?? "confirmation_code";
const VK_SECRET_KEY = process.env["VK_SECRET_KEY"] ?? "";
const VK_GROUP_TOKEN = process.env["VK_GROUP_TOKEN"] ?? "";
const VK_USER_TOKEN = process.env["VK_USER_TOKEN"] ?? "";

const VK_ADMIN_IDS = new Set(
  (process.env["VK_ADMIN_IDS"] ?? "").split(",").map((s) => s.trim()).filter(Boolean)
);

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function sendMessage(peerId: string, message: string): Promise<void> {
  if (!VK_GROUP_TOKEN) return;
  try {
    const params = new URLSearchParams({
      peer_id: peerId,
      message,
      random_id: String(Math.floor(Math.random() * 1e9)),
      access_token: VK_GROUP_TOKEN,
      v: "5.131",
    });
    await fetch(`https://api.vk.com/method/messages.send?${params.toString()}`);
  } catch {
    // ignore
  }
}

async function notifyAdmins(message: string): Promise<void> {
  for (const adminId of VK_ADMIN_IDS) {
    await sendMessage(adminId, message);
  }
}

async function getOrCreateUser(vkId: string) {
  let [user] = await db.select().from(usersTable).where(eq(usersTable.vkId, vkId));
  if (!user) {
    [user] = await db.insert(usersTable).values({ vkId }).returning();
  }
  return user;
}

async function recordGame(
  vkId: string,
  bet: number,
  winAmount: number,
  newBalance: number,
  gameType: string,
  cur: Awaited<ReturnType<typeof getOrCreateUser>>
) {
  const win = winAmount > 0;
  await db.update(usersTable).set({
    balance: newBalance,
    gamesPlayed: cur.gamesPlayed + 1,
    totalWon: cur.totalWon + (win ? winAmount : 0),
    totalLost: cur.totalLost + (win ? 0 : bet),
    biggestBet: Math.max(cur.biggestBet, bet),
    biggestWin: Math.max(cur.biggestWin, winAmount),
  }).where(eq(usersTable.vkId, vkId));

  await db.insert(transactionsTable).values({
    vkId,
    type: `${gameType}_bet`,
    amount: -bet,
    description: win ? `${gameType}: выигрыш ${winAmount}` : `${gameType}: проигрыш`,
  });
  if (win) {
    await db.insert(transactionsTable).values({
      vkId,
      type: `${gameType}_win`,
      amount: winAmount,
      description: `${gameType}: выигрыш`,
    });
  }
}

// ─── Ban check ───────────────────────────────────────────────────────────────

async function checkBanned(vkId: string, peerId: string): Promise<boolean> {
  const user = await getOrCreateUser(vkId);
  if (user.isBanned) {
    await sendMessage(peerId, "🚫 Ваш аккаунт заблокирован. Обратитесь к администратору.");
    return true;
  }
  return false;
}

// ─── Games ───────────────────────────────────────────────────────────────────

async function handleCasino(vkId: string, bet: number): Promise<string> {
  const user = await getOrCreateUser(vkId);
  if (bet <= 0) return "❌ Ставка должна быть больше 0.";
  if (user.balance < bet) return `❌ Недостаточно средств. Ваш баланс: ${user.balance} монет.`;

  const win = Math.random() < 0.45;
  const winAmount = win ? Math.floor(bet * 1.9) : 0;
  const newBalance = user.balance - bet + winAmount;
  await recordGame(vkId, bet, winAmount, newBalance, "казино", user);

  if (win) return `🎰 Удача! Вы выиграли ${winAmount} монет!\n💰 Баланс: ${newBalance} монет.`;
  return `🎰 Не повезло. Потеряно ${bet} монет.\n💰 Баланс: ${newBalance} монет.`;
}

async function handleRoulette(vkId: string, bet: number, choice: string): Promise<string> {
  const user = await getOrCreateUser(vkId);
  if (bet <= 0) return "❌ Ставка должна быть больше 0.";
  if (user.balance < bet) return `❌ Недостаточно средств. Ваш баланс: ${user.balance} монет.`;

  const spin = Math.floor(Math.random() * 37);
  const redNumbers = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
  const isRed = redNumbers.has(spin);
  const isBlack = spin !== 0 && !isRed;
  const resultEmoji = spin === 0 ? "🟢" : isRed ? "🔴" : "⚫";
  const normalizedChoice = choice.toLowerCase();

  let win = false;
  let winAmount = 0;

  if (normalizedChoice === "красное" || normalizedChoice === "red") {
    win = isRed; winAmount = win ? Math.floor(bet * 2) : 0;
  } else if (normalizedChoice === "чёрное" || normalizedChoice === "черное" || normalizedChoice === "black") {
    win = isBlack; winAmount = win ? Math.floor(bet * 2) : 0;
  } else if (normalizedChoice === "зеро" || normalizedChoice === "zero" || normalizedChoice === "0") {
    win = spin === 0; winAmount = win ? Math.floor(bet * 35) : 0;
  } else {
    const num = parseInt(normalizedChoice, 10);
    if (!isNaN(num) && num >= 0 && num <= 36) {
      win = spin === num; winAmount = win ? Math.floor(bet * 35) : 0;
    } else {
      return "❌ Пример: /рулетка 500 красное\nВарианты: красное, чёрное, зеро, число 0-36";
    }
  }

  const newBalance = user.balance - bet + winAmount;
  await recordGame(vkId, bet, winAmount, newBalance, "рулетка", user);

  if (win) return `🎡 Рулетка!\n${resultEmoji} Выпало: ${spin}\n✅ Выигрыш ${winAmount} монет!\n💰 Баланс: ${newBalance} монет.`;
  return `🎡 Рулетка!\n${resultEmoji} Выпало: ${spin}\n❌ Потеряно ${bet} монет.\n💰 Баланс: ${newBalance} монет.`;
}

async function handleDice(vkId: string, bet: number): Promise<string> {
  const user = await getOrCreateUser(vkId);
  if (bet <= 0) return "❌ Ставка должна быть больше 0.";
  if (user.balance < bet) return `❌ Недостаточно средств. Ваш баланс: ${user.balance} монет.`;

  const p1 = Math.ceil(Math.random() * 6), p2 = Math.ceil(Math.random() * 6);
  const b1 = Math.ceil(Math.random() * 6), b2 = Math.ceil(Math.random() * 6);
  const pTotal = p1 + p2, bTotal = b1 + b2;
  const win = pTotal > bTotal, draw = pTotal === bTotal;
  const winAmount = win ? Math.floor(bet * 1.9) : draw ? bet : 0;
  const newBalance = user.balance - bet + winAmount;

  if (!draw) await recordGame(vkId, bet, winAmount, newBalance, "кости", user);

  const d = (n: number) => ["⚀","⚁","⚂","⚃","⚄","⚅"][n - 1]!;
  const youStr = `Вы: ${d(p1)}${d(p2)} (${pTotal})`;
  const botStr = `Бот: ${d(b1)}${d(b2)} (${bTotal})`;

  if (draw) return `🎲 Кости!\n${youStr}\n${botStr}\n🤝 Ничья! Ставка возвращена.\n💰 Баланс: ${user.balance} монет.`;
  if (win) return `🎲 Кости!\n${youStr}\n${botStr}\n✅ Выигрыш ${winAmount} монет!\n💰 Баланс: ${newBalance} монет.`;
  return `🎲 Кости!\n${youStr}\n${botStr}\n❌ Потеряно ${bet} монет.\n💰 Баланс: ${newBalance} монет.`;
}

async function handleCoin(vkId: string, bet: number, choice: string): Promise<string> {
  const user = await getOrCreateUser(vkId);
  if (bet <= 0) return "❌ Ставка должна быть больше 0.";
  if (user.balance < bet) return `❌ Недостаточно средств. Ваш баланс: ${user.balance} монет.`;

  const result = Math.random() < 0.5 ? "орёл" : "решка";
  const norm = choice.toLowerCase();
  const win = ((norm === "орёл" || norm === "орел") && result === "орёл") || (norm === "решка" && result === "решка");
  const winAmount = win ? Math.floor(bet * 1.9) : 0;
  const newBalance = user.balance - bet + winAmount;
  await recordGame(vkId, bet, winAmount, newBalance, "монетка", user);

  const emoji = result === "орёл" ? "🦅" : "🪙";
  if (win) return `🪙 Монетка!\n${emoji} Выпало: ${result}\n✅ Выигрыш ${winAmount} монет!\n💰 Баланс: ${newBalance} монет.`;
  return `🪙 Монетка!\n${emoji} Выпало: ${result}\n❌ Потеряно ${bet} монет.\n💰 Баланс: ${newBalance} монет.`;
}

// ─── VK API helpers ──────────────────────────────────────────────────────────

async function getVkStickers(userId: string): Promise<string> {
  try {
    const items = await db.select().from(shopItemsTable).where(eq(shopItemsTable.isAvailable, true));
    if (items.length === 0) {
      return "🛍️ В магазине пока нет доступных стикерпаков.";
    }

    const list = items.map((s, i) => `${i + 1}. ${s.name} — ${s.price} монет (ID: ${s.id})`).join("\n");
    return `🎨 Доступные стикерпаки в продаже:\n\n${list}\n\nДля покупки напишите: /магазин купить [ID]`;
  } catch {
    return "❌ Не удалось получить список товаров. Попробуйте позже.";
  }
}

// ─── Admin commands ───────────────────────────────────────────────────────────

// Strip brackets like [123] → 123 in case user copies examples literally
function stripBrackets(s: string): string {
  return s.replace(/^\[/, "").replace(/\]$/, "");
}

async function handleAdminCommand(adminVkId: string, args: string[], rawArgs: string[]): Promise<string> {
  const cleanArgs = args.map(stripBrackets);
  args = cleanArgs;
  const cmd = (args[0] ?? "").toLowerCase();

  // ── /адм дать [vkId] [сумма] ──
  if (cmd === "дать" || cmd === "give") {
    const targetId = args[1]; const amount = parseInt(args[2] ?? "", 10);
    if (!targetId || isNaN(amount) || amount <= 0) return "❌ Использование: /адм дать [vkId] [сумма]";
    const target = await getOrCreateUser(targetId);
    await db.update(usersTable).set({ balance: target.balance + amount }).where(eq(usersTable.vkId, targetId));
    await db.insert(transactionsTable).values({ vkId: targetId, type: "admin_adjust", amount, description: `Начислено администратором (${adminVkId})` });
    return `✅ Пользователю ${targetId} начислено ${amount} монет.\n💰 Новый баланс: ${target.balance + amount}`;
  }

  // ── /адм забрать [vkId] [сумма] ──
  if (cmd === "забрать" || cmd === "take") {
    const targetId = args[1]; const amount = parseInt(args[2] ?? "", 10);
    if (!targetId || isNaN(amount) || amount <= 0) return "❌ Использование: /адм забрать [vkId] [сумма]";
    const target = await getOrCreateUser(targetId);
    const newBal = Math.max(0, target.balance - amount);
    await db.update(usersTable).set({ balance: newBal }).where(eq(usersTable.vkId, targetId));
    await db.insert(transactionsTable).values({ vkId: targetId, type: "admin_adjust", amount: -amount, description: `Списано администратором (${adminVkId})` });
    return `✅ У пользователя ${targetId} списано ${amount} монет.\n💰 Новый баланс: ${newBal}`;
  }

  // ── /адм баланс [vkId] [сумма] ──
  if (cmd === "баланс" || cmd === "balance") {
    const targetId = args[1]; const amount = parseInt(args[2] ?? "", 10);
    if (!targetId || isNaN(amount) || amount < 0) return "❌ Использование: /адм баланс [vkId] [сумма]";
    await getOrCreateUser(targetId);
    await db.update(usersTable).set({ balance: amount }).where(eq(usersTable.vkId, targetId));
    await db.insert(transactionsTable).values({ vkId: targetId, type: "admin_adjust", amount, description: `Баланс установлен администратором (${adminVkId})` });
    return `✅ Баланс пользователя ${targetId} установлен: ${amount} монет.`;
  }

  // ── /адм промокод [код] [награда] [лимит] ──
  if (cmd === "промокод" || cmd === "promo") {
    const code = (args[1] ?? "").toUpperCase();
    const reward = parseInt(args[2] ?? "", 10);
    const maxUses = args[3] ? parseInt(args[3], 10) : undefined;
    if (!code || isNaN(reward) || reward <= 0) return "❌ Использование: /адм промокод [код] [награда] [лимит]";
    try {
      await db.insert(promocodesTable).values({ code, reward, maxUses });
      return `✅ Промокод ${code} создан. Награда: ${reward} монет${maxUses ? `, лимит: ${maxUses}` : ""}.`;
    } catch {
      return `❌ Промокод ${code} уже существует.`;
    }
  }

  // ── /адм удалить [код] ──
  if (cmd === "удалить" || cmd === "delete") {
    const code = (args[1] ?? "").toUpperCase();
    if (!code) return "❌ Использование: /адм удалить [код]";
    const [promo] = await db.select().from(promocodesTable).where(eq(promocodesTable.code, code));
    if (!promo) return `❌ Промокод ${code} не найден.`;
    await db.delete(promocodesTable).where(eq(promocodesTable.code, code));
    return `✅ Промокод ${code} удалён.`;
  }

  // ── /адм вывод [id] одобрить|отклонить [причина] ──
  if (cmd === "вывод" || cmd === "withdraw") {
    const id = parseInt(args[1] ?? "", 10);
    const action = (args[2] ?? "").toLowerCase();
    const note = args.slice(3).join(" ");
    if (isNaN(id) || (action !== "одобрить" && action !== "отклонить" && action !== "approve" && action !== "reject"))
      return "❌ Использование: /адм вывод [id] одобрить|отклонить [причина]";
    const [w] = await db.select().from(withdrawalsTable).where(eq(withdrawalsTable.id, id));
    if (!w) return `❌ Заявка #${id} не найдена.`;
    const approved = action === "одобрить" || action === "approve";
    await db.update(withdrawalsTable).set({ status: approved ? "approved" : "rejected", adminNote: note || null }).where(eq(withdrawalsTable.id, id));
    return `✅ Заявка #${id} на вывод ${w.amount} монет ${approved ? "одобрена ✅" : "отклонена ❌"}.`;
  }

  // ── /адм профиль [vkId] ──
  if (cmd === "профиль" || cmd === "user") {
    const targetId = args[1];
    if (!targetId) return "❌ Использование: /адм профиль [vkId]";
    const [u] = await db.select().from(usersTable).where(eq(usersTable.vkId, targetId));
    if (!u) return `❌ Пользователь ${targetId} не найден.`;
    return `👤 Профиль ${targetId}:\n🏷 Ник: ${u.nickname ?? "не задан"}\n💰 Баланс: ${u.balance}\n🎮 Игр: ${u.gamesPlayed}\n📈 Выиграно: ${u.totalWon}\n📉 Проиграно: ${u.totalLost}\n🚫 Бан: ${u.isBanned ? "да" : "нет"}`;
  }

  // ── /адм статистика ──
  if (cmd === "статистика" || cmd === "stats") {
    const [usersRes] = await db.select({ total: count() }).from(usersTable);
    const [pendingRes] = await db.select({ total: count() }).from(withdrawalsTable).where(eq(withdrawalsTable.status, "pending"));
    const [promosRes] = await db.select({ total: count() }).from(promocodesTable).where(eq(promocodesTable.isActive, true));
    return `📊 Статистика бота:\n👥 Пользователей: ${usersRes?.total ?? 0}\n📤 Ожидают вывода: ${pendingRes?.total ?? 0}\n🎟 Активных промокодов: ${promosRes?.total ?? 0}`;
  }

  // ── /адм сброс [vkId] ──
  if (cmd === "сброс" || cmd === "reset") {
    const targetId = args[1];
    if (!targetId) return "❌ Использование: /адм сброс [vkId]";
    await db.update(usersTable).set({ gamesPlayed: 0, totalWon: 0, totalLost: 0, biggestBet: 0, biggestWin: 0 }).where(eq(usersTable.vkId, targetId));
    return `✅ Статистика пользователя ${targetId} сброшена.`;
  }

  // ── /адм бан [vkId] ──
  if (cmd === "бан" || cmd === "ban") {
    const targetId = args[1];
    if (!targetId) return "❌ Использование: /адм бан [vkId]";
    const [u] = await db.select().from(usersTable).where(eq(usersTable.vkId, targetId));
    if (!u) return `❌ Пользователь ${targetId} не найден.`;
    if (u.isBanned) return `ℹ️ Пользователь ${targetId} уже заблокирован.`;
    await db.update(usersTable).set({ isBanned: true }).where(eq(usersTable.vkId, targetId));
    await sendMessage(targetId, "🚫 Ваш аккаунт был заблокирован администратором.");
    return `✅ Пользователь ${targetId} заблокирован.`;
  }

  // ── /адм разбан [vkId] ──
  if (cmd === "разбан" || cmd === "unban") {
    const targetId = args[1];
    if (!targetId) return "❌ Использование: /адм разбан [vkId]";
    const [u] = await db.select().from(usersTable).where(eq(usersTable.vkId, targetId));
    if (!u) return `❌ Пользователь ${targetId} не найден.`;
    if (!u.isBanned) return `ℹ️ Пользователь ${targetId} не заблокирован.`;
    await db.update(usersTable).set({ isBanned: false }).where(eq(usersTable.vkId, targetId));
    await sendMessage(targetId, "✅ Ваш аккаунт был разблокирован.");
    return `✅ Пользователь ${targetId} разблокирован.`;
  }

  // ── /адм рассылка [текст] ──
  if (cmd === "рассылка" || cmd === "broadcast") {
    const text = rawArgs.slice(1).join(" ");
    if (!text) return "❌ Использование: /адм рассылка [текст сообщения]";
    const allUsers = await db.select({ vkId: usersTable.vkId }).from(usersTable);
    let sent = 0;
    for (const u of allUsers) {
      try {
        await sendMessage(u.vkId, `📢 Рассылка от администрации:\n\n${text}`);
        sent++;
      } catch {
        // skip failed sends
      }
    }
    return `✅ Рассылка отправлена ${sent} из ${allUsers.length} пользователей.`;
  }

  // ── /адм товар [название] [цена] [описание...] ──
  if (cmd === "товар" || cmd === "item") {
    const name = rawArgs[1];
    const price = parseInt(args[2] ?? "", 10);
    const description = rawArgs.slice(3).join(" ") || "";
    if (!name || isNaN(price) || price <= 0) return "❌ Использование: /адм товар [название] [цена] [описание]";
    const [item] = await db.insert(shopItemsTable).values({ name, price, description }).returning();
    return `✅ Товар добавлен:\n🆔 ID: ${item?.id}\n📦 ${name}\n💰 Цена: ${price} монет${description ? `\n📝 ${description}` : ""}`;
  }

  // ── /адм удалить_товар [id] ──
  if (cmd === "удалить_товар" || cmd === "delete_item") {
    const itemId = parseInt(args[1] ?? "", 10);
    if (isNaN(itemId)) return "❌ Использование: /адм удалить_товар [id]";
    const [item] = await db.select().from(shopItemsTable).where(eq(shopItemsTable.id, itemId));
    if (!item) return `❌ Товар #${itemId} не найден.`;
    await db.update(shopItemsTable).set({ isAvailable: false }).where(eq(shopItemsTable.id, itemId));
    return `✅ Товар «${item.name}» (ID: ${itemId}) удалён из магазина.`;
  }

  // ── /адм вседали [сумма] ──
  if (cmd === "вседали" || cmd === "giveall") {
    const amount = parseInt(args[1] ?? "", 10);
    if (isNaN(amount) || amount <= 0) return "❌ Использование: /адм вседали [сумма]";
    const allUsers = await db.select().from(usersTable);
    for (const u of allUsers) {
      await db.update(usersTable).set({ balance: u.balance + amount }).where(eq(usersTable.vkId, u.vkId));
      await db.insert(transactionsTable).values({ vkId: u.vkId, type: "admin_giveall", amount, description: `Массовое начисление от администратора` });
    }
    return `✅ ${amount} монет начислено всем ${allUsers.length} пользователям.`;
  }

  // ── /адм топ [лимит] ──
  if (cmd === "топ" || cmd === "top") {
    const limit = parseInt(args[1] ?? "10", 10);
    const topUsers = await db.select().from(usersTable).orderBy(desc(usersTable.balance)).limit(Math.min(limit, 50));
    if (topUsers.length === 0) return "📊 Пользователей пока нет.";
    const list = topUsers.map((u, i) => `${i + 1}. ${u.nickname ?? `id${u.vkId}`} — ${u.balance} монет (игр: ${u.gamesPlayed})`).join("\n");
    return `🏆 Топ игроков по балансу:\n\n${list}`;
  }

  // ── /адм заявки ──
  if (cmd === "заявки" || cmd === "pending") {
    const pending = await db.select().from(withdrawalsTable).where(eq(withdrawalsTable.status, "pending")).orderBy(desc(withdrawalsTable.createdAt)).limit(20);
    if (pending.length === 0) return "✅ Ожидающих заявок нет.";
    const list = pending.map((w) => {
      const date = w.createdAt.toLocaleDateString("ru-RU");
      return `#${w.id} | VK: ${w.vkId} | ${w.amount} монет → ${w.wallet} | ${date}`;
    }).join("\n");
    return `📤 Ожидающие заявки (${pending.length}):\n\n${list}\n\nОдобрить: /адм вывод [id] одобрить\nОтклонить: /адм вывод [id] отклонить`;
  }

  // ── /адм покупки ──
  if (cmd === "покупки" || cmd === "purchases") {
    const pending = await db.select().from(purchasesTable).where(eq(purchasesTable.status, "pending")).orderBy(desc(purchasesTable.createdAt)).limit(20);
    if (pending.length === 0) return "✅ Ожидающих выдачи покупок нет.";
    const list = [];
    for (const p of pending) {
      const [item] = await db.select().from(shopItemsTable).where(eq(shopItemsTable.id, p.shopItemId));
      const date = p.createdAt.toLocaleDateString("ru-RU");
      list.push(`#${p.id} | VK: ${p.vkId} | Товар: ${item?.name ?? "Неизвестный"} (${p.pricePaid} монет) | ${date}`);
    }
    return `🛍️ Ожидающие выдачи покупки (${pending.length}):\n\n${list.join("\n")}\n\nВыдать: /адм покупка [id] выдать\nОтклонить: /адм покупка [id] отклонить`;
  }

  // ── /адм покупка [id] выдать|отклонить [причина] ──
  if (cmd === "покупка" || cmd === "purchase") {
    const id = parseInt(args[1] ?? "", 10);
    const action = (args[2] ?? "").toLowerCase();
    const note = args.slice(3).join(" ");
    if (isNaN(id) || (action !== "одобрить" && action !== "выдать" && action !== "отклонить" && action !== "approve" && action !== "reject"))
      return "❌ Использование: /адм покупка [id] выдать|отклонить [причина]";
    
    const [p] = await db.select().from(purchasesTable).where(eq(purchasesTable.id, id));
    if (!p) return `❌ Заявка на покупку #${id} не найдена.`;
    if (p.status !== "pending") return `❌ Заявка #${id} уже обработана (статус: ${p.status}).`;

    const approved = action === "одобрить" || action === "выдать" || action === "approve";
    if (approved) {
      await db.update(purchasesTable).set({ status: "approved", adminNote: note || null }).where(eq(purchasesTable.id, id));
      await sendMessage(p.vkId, `✅ Ваша покупка #${id} одобрена администратором и выдана! Спасибо за покупку.`);
      return `✅ Покупка #${id} одобрена и выдана!`;
    } else {
      // Отклонение покупки - возвращаем монеты
      await db.update(purchasesTable).set({ status: "rejected", adminNote: note || null }).where(eq(purchasesTable.id, id));
      const target = await getOrCreateUser(p.vkId);
      await db.update(usersTable).set({ balance: target.balance + p.pricePaid }).where(eq(usersTable.vkId, p.vkId));
      await db.insert(transactionsTable).values({
        vkId: p.vkId,
        type: "purchase_refund",
        amount: p.pricePaid,
        description: `Возврат за отклонённую покупку #${id}${note ? `: ${note}` : ""}`
      });
      await sendMessage(p.vkId, `❌ Ваша покупка #${id} была отклонена администратором${note ? ` (причина: ${note})` : ""}. Монеты (${p.pricePaid} шт.) возвращены на баланс.`);
      return `❌ Покупка #${id} отклонена. Монеты (${p.pricePaid} шт.) возвращены пользователю.`;
    }
  }

  return `🔧 Команды администратора:\n\n💰 Баланс:\n/адм дать [id] [сумма]\n/адм забрать [id] [сумма]\n/адм баланс [id] [сумма]\n/адм вседали [сумма]\n\n🎟 Промокоды:\n/адм промокод [код] [награда] [лимит]\n/адм удалить [код]\n\n📤 Вывод:\n/адм вывод [id] одобрить|отклонить\n/адм заявки\n\n🛍️ Магазин:\n/адм товар [название] [цена] [описание]\n/адм удалить_товар [id]\n/адм покупки\n/адм покупка [id] выдать|отклонить\n\n👤 Пользователи:\n/адм профиль [id]\n/адм бан [id]\n/адм разбан [id]\n/адм сброс [id]\n/адм топ [лимит]\n\n📢 Другое:\n/адм рассылка [текст]\n/адм статистика`;
}

// ─── Webhook ──────────────────────────────────────────────────────────────────

router.post("/vk/webhook", async (req, res) => {
  const event = req.body;

  if (event.type === "confirmation") {
    res.send(VK_CONFIRMATION_CODE);
    return;
  }

  if (VK_SECRET_KEY && event.secret !== VK_SECRET_KEY) {
    res.status(403).send("forbidden");
    return;
  }


  res.send("ok");

  if (event.type !== "message_new") return;

  const msg = event.object?.message;
  if (!msg) return;

  const vkId = String(msg.from_id);
  const peerId = String(msg.peer_id || msg.from_id);
  const rawText: string = (msg.text ?? "").trim();
  const rawParts = rawText.split(/\s+/);

  // Нормализуем: убираем ведущий / и переводим в нижний регистр
  const normText = rawText.toLowerCase().replace(/^\//, "");
  const parts = normText.split(/\s+/);
  const cmd = parts[0] ?? "";

  // ── Команды администратора (/адм) ────────────────────────
  if (cmd === "адм" || cmd === "adm") {
    if (!VK_ADMIN_IDS.has(vkId)) {
      await sendMessage(peerId, "🚫 У вас нет прав администратора.");
      return;
    }
    const reply = await handleAdminCommand(vkId, parts.slice(1), rawParts.slice(1));
    await sendMessage(peerId, reply);
    return;
  }

  // ── /пинг ─────────────────────────────────────────────────
  if (cmd === "пинг" || cmd === "ping") {
    const start = Date.now();
    await sendMessage(peerId, `🏓 Понг! Бот работает.\n⏱ Задержка: ${Date.now() - start}мс`);
    return;
  }

  // ── /профиль ──────────────────────────────────────────────
  if (cmd === "профиль" || cmd === "profile") {
    const user = await getOrCreateUser(vkId);
    const nick = user.nickname ? `🏷 Ник: ${user.nickname}\n` : "";
    const winrate = user.gamesPlayed > 0 ? Math.round((user.totalWon / (user.totalWon + user.totalLost)) * 100) : 0;
    const bannedStr = user.isBanned ? "\n🚫 Статус: ЗАБЛОКИРОВАН" : "";
    await sendMessage(
      peerId,
      `👤 Ваш профиль\n${nick}💰 Баланс: ${user.balance} монет\n🎮 Игр сыграно: ${user.gamesPlayed}\n📈 Выиграно: ${user.totalWon} монет\n📉 Проиграно: ${user.totalLost} монет\n🏆 Макс. ставка: ${user.biggestBet}\n🌟 Макс. выигрыш: ${user.biggestWin}\n📊 Винрейт: ${winrate}%${bannedStr}`
    );
    return;
  }

  // ── /банк ─────────────────────────────────────────────────
  if (cmd === "банк" || cmd === "bank") {
    const user = await getOrCreateUser(vkId);
    await sendMessage(peerId, `💰 Ваш баланс: ${user.balance} монет`);
    return;
  }

  // ── /ник поставить <ник> / /ник посмотреть <ник> ─────────
  if (cmd === "ник" || cmd === "nick") {
    const sub = parts[1];

    if (sub === "поставить" || sub === "set") {
      const newNick = rawParts[2];
      if (!newNick) {
        await sendMessage(peerId, "❌ Укажите никнейм.\nПример: /ник поставить КрутойИгрок");
        return;
      }
      if (!/^[a-zA-Zа-яА-ЯёЁ0-9_]{2,20}$/.test(newNick)) {
        await sendMessage(peerId, "❌ Ник должен содержать от 2 до 20 символов (буквы, цифры, _)");
        return;
      }
      // Проверяем уникальность
      const [exists] = await db.select().from(usersTable).where(eq(usersTable.nickname, newNick));
      if (exists && exists.vkId !== vkId) {
        await sendMessage(peerId, `❌ Ник «${newNick}» уже занят.`);
        return;
      }
      await getOrCreateUser(vkId);
      await db.update(usersTable).set({ nickname: newNick }).where(eq(usersTable.vkId, vkId));
      await sendMessage(peerId, `✅ Ваш новый никнейм: ${newNick}`);
      return;
    }

    if (sub === "посмотреть" || sub === "look") {
      const targetNick = rawParts[2];
      if (!targetNick) {
        await sendMessage(peerId, "❌ Укажите никнейм.\nПример: /ник посмотреть КрутойИгрок");
        return;
      }
      const [target] = await db.select().from(usersTable).where(eq(usersTable.nickname, targetNick));
      if (!target) {
        await sendMessage(peerId, `❌ Игрок с ником «${targetNick}» не найден.`);
        return;
      }
      const winrate = target.gamesPlayed > 0 ? Math.round((target.totalWon / (target.totalWon + target.totalLost)) * 100) : 0;
      await sendMessage(
        peerId,
        `👤 Профиль: ${targetNick}\n💰 Баланс: ${target.balance} монет\n🎮 Игр: ${target.gamesPlayed}\n📈 Выиграно: ${target.totalWon}\n📉 Проиграно: ${target.totalLost}\n📊 Винрейт: ${winrate}%`
      );
      return;
    }

    await sendMessage(peerId, "ℹ️ Команды:\n/ник поставить <ник> — установить никнейм\n/ник посмотреть <ник> — профиль игрока");
    return;
  }

  // ── /история операций ─────────────────────────────────────
  if (normText === "история операций" || normText === "история") {
    const txs = await db
      .select()
      .from(transactionsTable)
      .where(eq(transactionsTable.vkId, vkId))
      .orderBy(desc(transactionsTable.createdAt))
      .limit(10);

    if (txs.length === 0) {
      await sendMessage(peerId, "📋 У вас пока нет операций.");
      return;
    }

    const lines = txs.map((t) => {
      const sign = t.amount > 0 ? "+" : "";
      const date = t.createdAt.toLocaleDateString("ru-RU");
      return `${date} ${sign}${t.amount} — ${t.description ?? t.type}`;
    });
    await sendMessage(peerId, `📋 Последние операции:\n\n${lines.join("\n")}`);
    return;
  }

  // ── /реши <выражение> ─────────────────────────────────────
  if (cmd === "реши" || cmd === "calc") {
    const expr = rawText
      .replace(/^\/?(\реши|calc)\s*/i, "")
      .replace(/[^0-9+\-*/().%,. ]/g, "")
      .replace(",", ".")
      .replace(/(\d+(?:\.\d+)?)%\s*(\d+(?:\.\d+)?)/g, "($1 / 100 * $2)")
      .replace(/(\d+(?:\.\d+)?)%/g, "($1 / 100)");
    if (!expr) {
      await sendMessage(peerId, "❌ Укажите выражение.\nПример: /реши 12.5%200");
      return;
    }
    try {
      // eslint-disable-next-line no-new-func
      const result = Function(`"use strict"; return (${expr})`)();
      await sendMessage(peerId, `🧮 ${expr} = ${result}`);
    } catch {
      await sendMessage(peerId, "❌ Не удалось вычислить выражение.");
    }
    return;
  }

  // ── /стикеры ──────────────────────────────────────────────
  if (cmd === "стикеры" || cmd === "stickers") {
    const reply = await getVkStickers(vkId);
    await sendMessage(peerId, reply);
    return;
  }

  // ── /казино стата / /казино <ставка> ─────────────────────
  if (cmd === "казино" || cmd === "casino") {
    if (parts[1] === "стата" || parts[1] === "stat" || parts[1] === "stats") {
      // Глобальная статистика казино
      const [activeUsersRes] = await db.select({ total: count() }).from(usersTable).where(sql`${usersTable.gamesPlayed} > 0`);
      const [totalGamesRes] = await db.select({ total: sum(usersTable.gamesPlayed) }).from(usersTable);
      const [totalWonRes] = await db.select({ total: sum(usersTable.totalWon) }).from(usersTable);
      const [totalLostRes] = await db.select({ total: sum(usersTable.totalLost) }).from(usersTable);
      const turnover = Math.abs(Number(totalWonRes?.total ?? 0)) + Math.abs(Number(totalLostRes?.total ?? 0));
      await sendMessage(
        peerId,
        `🎰 Статистика казино (глобальная):\n\n👥 Активных игроков: ${activeUsersRes?.total ?? 0}\n🎮 Всего игр сыграно: ${totalGamesRes?.total ?? 0}\n💰 Общий оборот: ${turnover} монет\n📈 Всего выиграно: ${totalWonRes?.total ?? 0} монет\n📉 Всего проиграно: ${totalLostRes?.total ?? 0} монет`
      );
      return;
    }

    if (await checkBanned(vkId, peerId)) return;
    const bet = parseInt(parts[1] ?? "0", 10);
    if (isNaN(bet) || bet <= 0) {
      await sendMessage(peerId, "❌ Пример: /казино 100\nИли: /казино стата");
      return;
    }
    await sendMessage(peerId, await handleCasino(vkId, bet));
    return;
  }

  // ── /рулетка <ставка> <ставка_тип> ──────────────────────
  if (cmd === "рулетка" || cmd === "roulette") {
    if (await checkBanned(vkId, peerId)) return;
    const bet = parseInt(parts[1] ?? "0", 10);
    const choice = parts[2] ?? "красное";
    if (isNaN(bet) || bet <= 0) {
      await sendMessage(peerId, "❌ Пример: /рулетка 500 красное\nВарианты: красное, чёрное, зеро, число 0-36");
      return;
    }
    await sendMessage(peerId, await handleRoulette(vkId, bet, choice));
    return;
  }

  // ── /кости <ставка> ──────────────────────────────────────
  if (cmd === "кости" || cmd === "dice") {
    if (await checkBanned(vkId, peerId)) return;
    const bet = parseInt(parts[1] ?? "0", 10);
    if (isNaN(bet) || bet <= 0) { await sendMessage(peerId, "❌ Пример: /кости 200"); return; }
    await sendMessage(peerId, await handleDice(vkId, bet));
    return;
  }

  // ── /монетка <ставка> <орёл|решка> ───────────────────────
  if (cmd === "монетка" || cmd === "coin") {
    if (await checkBanned(vkId, peerId)) return;
    const bet = parseInt(parts[1] ?? "0", 10);
    const choice = parts[2] ?? "орёл";
    if (isNaN(bet) || bet <= 0) { await sendMessage(peerId, "❌ Пример: /монетка 100 орёл"); return; }
    await sendMessage(peerId, await handleCoin(vkId, bet, choice));
    return;
  }

  // ── /магазин / /магазин купить <id> ──────────────────────
  if (cmd === "магазин" || cmd === "shop") {
    if (parts[1] === "купить" || parts[1] === "buy") {
      if (await checkBanned(vkId, peerId)) return;
      const itemId = parseInt(parts[2] ?? "0", 10);
      if (isNaN(itemId)) { await sendMessage(peerId, "❌ Пример: /магазин купить 1"); return; }
      const [item] = await db.select().from(shopItemsTable).where(and(eq(shopItemsTable.id, itemId), eq(shopItemsTable.isAvailable, true)));
      if (!item) { await sendMessage(peerId, "❌ Товар не найден."); return; }
      const user = await getOrCreateUser(vkId);
      if (user.balance < item.price) { await sendMessage(peerId, `❌ Нужно ${item.price} монет, у вас ${user.balance}.`); return; }
      
      // Списываем баланс сразу
      await db.update(usersTable).set({ balance: user.balance - item.price }).where(eq(usersTable.vkId, vkId));
      
      // Создаем покупку в статусе "pending"
      const [p] = await db.insert(purchasesTable).values({
        vkId,
        shopItemId: item.id,
        pricePaid: item.price,
        status: "pending"
      }).returning();
      
      await db.insert(transactionsTable).values({
        vkId,
        type: "purchase",
        amount: -item.price,
        description: `Заявка на покупку: ${item.name} (Запрос #${p?.id})`
      });
      
      await sendMessage(peerId, `✅ Запрос #${p?.id} на покупку «${item.name}» успешно создан. С баланса списано ${item.price} монет.\nОжидайте выдачи администратором.`);
      
      await notifyAdmins(
        `🛍️ Новая покупка стикерпака!\n🆔 Запрос: #${p?.id}\n👤 Игрок: vk.com/id${vkId} (ID: ${vkId})\n📦 Товар: ${item.name} (${item.price} монет)\n\nДля выдачи: /адм покупка ${p?.id} выдать\nДля отклонения: /адм покупка ${p?.id} отклонить [причина]`
      );
      return;
    }

    const items = await db.select().from(shopItemsTable).where(eq(shopItemsTable.isAvailable, true));
    if (items.length === 0) { await sendMessage(peerId, "🛍️ Магазин пуст."); return; }
    const list = items.map((i) => `${i.id}. ${i.name} — ${i.price} монет`).join("\n");
    await sendMessage(peerId, `🛍️ Магазин стикеров:\n${list}\n\nКупить: /магазин купить <номер>`);
    return;
  }

  // ── /промокод <код> ───────────────────────────────────────
  if (cmd === "промокод" || cmd === "promo") {
    if (await checkBanned(vkId, peerId)) return;
    const code = rawParts[1];
    if (!code) { await sendMessage(peerId, "❌ Пример: /промокод WELCOME2024"); return; }
    const [promo] = await db.select().from(promocodesTable).where(and(eq(promocodesTable.code, code.toUpperCase()), eq(promocodesTable.isActive, true)));
    if (!promo) { await sendMessage(peerId, "❌ Промокод не найден или неактивен."); return; }
    const [alreadyUsed] = await db.select().from(promocodeUsersTable).where(and(eq(promocodeUsersTable.promocodeId, promo.id), eq(promocodeUsersTable.vkId, vkId)));
    if (alreadyUsed) { await sendMessage(peerId, "❌ Вы уже использовали этот промокод."); return; }
    if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) { await sendMessage(peerId, "❌ Лимит использований исчерпан."); return; }
    const user = await getOrCreateUser(vkId);
    const reward = promo.multiplier ? Math.floor(user.balance * promo.multiplier) : promo.reward;
    await db.update(usersTable).set({ balance: user.balance + reward }).where(eq(usersTable.vkId, vkId));
    await db.update(promocodesTable).set({ usedCount: promo.usedCount + 1 }).where(eq(promocodesTable.id, promo.id));
    await db.insert(promocodeUsersTable).values({ promocodeId: promo.id, vkId });
    await db.insert(transactionsTable).values({ vkId, type: "promo", amount: reward, description: `Промокод: ${code}` });
    await sendMessage(peerId, `✅ Промокод активирован! +${reward} монет.\n💰 Баланс: ${user.balance + reward} монет.`);
    return;
  }

  // ── /вывод <сумма> <кошелёк> ─────────────────────────────
  if (cmd === "вывод" || cmd === "withdraw") {
    if (await checkBanned(vkId, peerId)) return;
    const amount = parseInt(parts[1] ?? "0", 10);
    const wallet = rawParts[2];
    if (isNaN(amount) || amount <= 0 || !wallet) {
      await sendMessage(peerId, "❌ Пример: /вывод 1000 4000000000");
      return;
    }
    const user = await getOrCreateUser(vkId);
    if (user.balance < amount) { await sendMessage(peerId, `❌ Недостаточно средств. Баланс: ${user.balance}`); return; }
    await db.update(usersTable).set({ balance: user.balance - amount }).where(eq(usersTable.vkId, vkId));
    await db.insert(transactionsTable).values({ vkId, type: "withdrawal", amount: -amount, description: `Заявка на вывод → ${wallet}` });
    const [newWithdrawal] = await db.insert(withdrawalsTable).values({ vkId, amount, wallet, status: "pending" }).returning();
    await sendMessage(peerId, `✅ Заявка #${newWithdrawal?.id} на вывод ${amount} монет на ${wallet} создана.\n💰 Баланс: ${user.balance - amount} монет.\nОжидайте обработки.`);
    await notifyAdmins(
      `📤 Новая заявка #${newWithdrawal?.id ?? "?"}!\n👤 VK ID: ${vkId}\n💰 Сумма: ${amount} монет\n💳 Кошелёк: ${wallet}\n\nОдобрить: /адм вывод ${newWithdrawal?.id ?? "?"} одобрить\nОтклонить: /адм вывод ${newWithdrawal?.id ?? "?"} отклонить`
    );
    return;
  }

  // ── /помощь ───────────────────────────────────────────────
  if (cmd === "помощь" || cmd === "help" || cmd === "команды" || cmd === "старт" || cmd === "start") {
    await sendMessage(
      peerId,
      `🤖 Список команд:\n\n👤 Профиль:\n/профиль — полный профиль\n/банк — текущий баланс\n/ник поставить <ник>\n/ник посмотреть <ник>\n/история операций\n\n🎰 Игры:\n/казино <ставка>\n/казино стата\n/рулетка <ставка> красное|чёрное|0-36\n/кости <ставка>\n/монетка <ставка> орёл|решка\n\n🛍️ Магазин:\n/магазин\n/магазин купить <номер>\n\n🎟 Прочее:\n/промокод <код>\n/вывод <сумма> <кошелёк>\n/реши <выражение>\n/стикеры\n/пинг`
    );
    return;
  }
});

export default router;
