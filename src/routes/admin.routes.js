import express from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { verifyToken, verifyAdmin } from "../middlewares/auth.middleware.js";

const router = express.Router();

router.get("/operators", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const database = mongoose.connection.db;
    const operators = await database.collection("user")
      .find(
        { role: "operator", isVerified: { $ne: true } },
        { projection: { name: 1, email: 1, phone: 1, district: 1, farmName: 1, createdAt: 1 } }
      )
      .sort({ createdAt: 1 })
      .toArray();

    res.json({ success: true, count: operators.length, data: operators });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load operator applications." });
  }
});

router.patch("/operators/:id/verify", verifyToken, verifyAdmin, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid operator ID." });
    }

    const database = mongoose.connection.db;
    const result = await database.collection("user").updateOne(
      { _id: new ObjectId(req.params.id), role: "operator" },
      { $set: { isVerified: true, updatedAt: new Date() } }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({ success: false, message: "Operator account was not found." });
    }

    res.json({ success: true, message: "Farmer Group verified successfully." });
  } catch {
    res.status(500).json({ success: false, message: "Unable to verify this operator." });
  }
});

export default router;
