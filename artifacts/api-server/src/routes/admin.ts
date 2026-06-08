import { Router } from "express";
import jwt from "jsonwebtoken";
import { AdminLoginBody } from "@workspace/api-zod";

const router = Router();

const JWT_SECRET = process.env["SESSION_SECRET"] ?? "vkbot-admin-secret";
const ADMIN_SECRET = process.env["ADMIN_SECRET"] ?? "admin123";

router.post("/admin/login", (req, res) => {
  const parsed = AdminLoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }

  const { password } = parsed.data;

  if (password.trim() !== ADMIN_SECRET.trim()) {
    res.status(401).json({ error: "Invalid password" });
    return;
  }

  const token = jwt.sign({ admin: true }, JWT_SECRET, { expiresIn: "24h" });
  res.json({ token });
});

export default router;
