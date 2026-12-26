import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import {
  verifyToken,
  verifyUser,
  verifyOperator,
  verifyAdmin,
} from "./middlewares/auth.middleware.js";
import cropRoutes from "./routes/crop.routes.js";
import batchRoutes from "./routes/batch.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import orderRoutes from "./routes/order.routes.js";
import paymentRoutes from "./routes/payment.routes.js";
import aiRoutes from "./routes/ai.routes.js";

const createApp = (auth) => {
  const app = express();

  app.use(
    cors({
      origin: [
        process.env.CLIENT_URL,
        "http://localhost:3000",
        "http://localhost:3001",
        "http://localhost:3002",
      ].filter(Boolean),
      credentials: true,
    })
  );

  app.all("/api/auth/*splat", toNodeHandler(auth));
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  app.use("/api/crops", cropRoutes);
  app.use("/api/batches", batchRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/orders", orderRoutes);
  app.use("/api/payments", paymentRoutes);
  app.use("/api/ai", aiRoutes);

  app.get("/", (req, res) => {
    res.status(200).json({
      success: true,
      message: "NabannaMart API is running",
    });
  });

  app.get("/api/health", (req, res) => {
    res.status(200).json({
      success: true,
      message: "Server is healthy",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/test/protected", verifyToken, (req, res) => {
    res.json({
      success: true,
      message: "JWT verification successful",
      user: req.user,
    });
  });

  app.get("/api/test/buyer", verifyToken, verifyUser, (req, res) => {
    res.json({ success: true, message: "Buyer access granted" });
  });

  app.get("/api/test/operator", verifyToken, verifyOperator, (req, res) => {
    res.json({ success: true, message: "Verified operator access granted" });
  });

  app.get("/api/test/admin", verifyToken, verifyAdmin, (req, res) => {
    res.json({ success: true, message: "Admin access granted" });
  });

  return app;
};

export default createApp;
