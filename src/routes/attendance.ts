import { Router } from "express";
import { getDailyHours, handleTap } from "../controllers/attendanceController";

const router = Router();

router.post("/tap", handleTap);
router.get("/daily-hours", getDailyHours);

export default router;