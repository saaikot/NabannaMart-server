import express from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import Crop from "../models/Crop.js";
import Batch from "../models/Batch.js";
import Order from "../models/Order.js";
import { verifyToken, verifyAdmin } from "../middlewares/auth.middleware.js";

const router = express.Router();

router.get("/overview", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const database = mongoose.connection.db;
    const [
      totalUsers,
      totalOperators,
      pendingOperators,
      totalCrops,
      totalBatches,
      orderCount,
      paidOrderCount,
      revenueResult,
      batchStatuses,
      orderStatuses,
      recentOrders,
    ] = await Promise.all([
      database.collection("user").countDocuments({}),
      database.collection("user").countDocuments({ role: "operator" }),
      database.collection("user").countDocuments({ role: "operator", isVerified: { $ne: true } }),
      Crop.countDocuments({ isActive: true }),
      Batch.countDocuments({}),
      Order.countDocuments({}),
      Order.countDocuments({ paymentStatus: "paid" }),
      Order.aggregate([
        { $match: { paymentStatus: "paid" } },
        { $group: { _id: null, total: { $sum: "$totalAmount" } } },
      ]),
      Batch.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Order.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Order.find().sort({ createdAt: -1 }).limit(6)
        .select("orderNumber buyerName batchTitle totalAmount paymentStatus status createdAt")
        .lean(),
    ]);

    return res.json({
      success: true,
      data: {
        metrics: {
          totalUsers,
          totalOperators,
          pendingOperators,
          totalCrops,
          totalBatches,
          totalOrders: orderCount,
          paidOrders: paidOrderCount,
          totalRevenue: revenueResult[0]?.total || 0,
        },
        batchStatuses: batchStatuses.map((item) => ({ status: item._id, count: item.count })),
        orderStatuses: orderStatuses.map((item) => ({ status: item._id, count: item.count })),
        recentOrders,
      },
    });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to load admin overview." });
  }
});

router.get("/batches", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = 12;
    const filter = {};
    if (req.query.status && req.query.status !== "all") filter.status = String(req.query.status);
    if (req.query.search && String(req.query.search).trim()) {
      const term = String(req.query.search).trim().slice(0, 80);
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [{ title: regex }, { cropName: regex }, { operatorName: regex }, { district: regex }];
    }
    const [items, total] = await Promise.all([
      Batch.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select("-__v").lean(),
      Batch.countDocuments(filter),
    ]);
    return res.json({ success: true, data: items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error("Admin batches error:", error);
    return res.status(500).json({ success: false, message: "Unable to load marketplace batches." });
  }
});
router.get("/operators", verifyToken, verifyAdmin, async (req, res) => {");
      const term = new RegExp(escaped, "i");
      filter.$or = [{ title: term }, { cropName: term }, { operatorName: term }, { district: term }];
    }
    const [items, total] = await Promise.all([
      Batch.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select("-__v").lean(),
      Batch.countDocuments(filter),
    ]);
    res.json({ success: true, data: items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load marketplace batches." });
  }
});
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
