import express from "express";
import "dotenv/config";
import attendanceRoutes from "./routes/attendance";

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "tap-in-backend" });
});

app.use("/api/attendance", attendanceRoutes);

app.listen(PORT, () => {
  console.log(`Server běží na http://localhost:${PORT}`);
});