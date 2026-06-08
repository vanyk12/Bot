import { Router, type IRouter } from "express";
import healthRouter from "./health";
import adminRouter from "./admin";
import usersRouter from "./users";
import transactionsRouter from "./transactions";
import withdrawalsRouter from "./withdrawals";
import promocodesRouter from "./promocodes";
import shopRouter from "./shop";
import statsRouter from "./stats";
import vkbotRouter from "./vkbot";

const router: IRouter = Router();

router.use(healthRouter);
router.use(adminRouter);
router.use(usersRouter);
router.use(transactionsRouter);
router.use(withdrawalsRouter);
router.use(promocodesRouter);
router.use(shopRouter);
router.use(statsRouter);
router.use(vkbotRouter);

export default router;
