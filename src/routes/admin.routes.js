import express from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import Crop from "../models/Crop.js";
import Batch from "../models/Batch.js";
import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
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


router.get("/crops", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const crops = await Crop.find({}).sort({ name: 1 }).lean();
    return res.json({ success: true, data: crops });
  } catch (error) {
    console.error("Admin crops error:", error);
    return res.status(500).json({ success: false, message: "Unable to load crop catalog." });
  }
});

router.post("/crops", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const { name, category, description, unit, imageUrl, isActive } = req.body || {};
    if (!name?.trim() || !category || !description?.trim()) {
      return res.status(400).json({ success: false, message: "Name, category and description are required." });
    }
    const slug = name.trim().toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    const crop = await Crop.create({ name: name.trim(), slug, category, description: description.trim(), unit: unit || "kg", imageUrl: imageUrl || "", isActive: isActive !== false });
    return res.status(201).json({ success: true, data: crop });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: "A crop with this name already exists." });
    if (error.name === "ValidationError") return res.status(400).json({ success: false, message: error.message });
    console.error("Admin create crop error:", error);
    return res.status(500).json({ success: false, message: "Unable to create crop." });
  }
});

router.patch("/crops/:id", verifyToken, verifyAdmin, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid crop ID." });
    const updates = {};
    for (const key of ["name", "category", "description", "unit", "imageUrl", "isActive"]) {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) updates[key] = req.body[key];
    }
    if (typeof updates.name === "string") {
      updates.name = updates.name.trim();
      updates.slug = updates.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    }
    if (typeof updates.description === "string") updates.description = updates.description.trim();
    const crop = await Crop.findByIdAndUpdate(req.params.id, { $set: updates }, { new: true, runValidators: true });
    if (!crop) return res.status(404).json({ success: false, message: "Crop not found." });
    return res.json({ success: true, data: crop });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: "A crop with this name already exists." });
    if (error.name === "ValidationError") return res.status(400).json({ success: false, message: error.message });
    console.error("Admin update crop error:", error);
    return res.status(500).json({ success: false, message: "Unable to update crop." });
  }
});

router.delete("/crops/:id", verifyToken, verifyAdmin, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid crop ID." });
    const crop = await Crop.findById(req.params.id);
    if (!crop) return res.status(404).json({ success: false, message: "Crop not found." });
    const batchesUsingCrop = await Batch.countDocuments({ cropId: crop._id });
    if (batchesUsingCrop > 0) return res.status(409).json({ success: false, message: "This crop is used by harvest batches. Deactivate it instead of deleting." });
    await crop.deleteOne();
    return res.json({ success: true, message: "Crop deleted successfully." });
  } catch (error) {
    console.error("Admin delete crop error:", error);
    return res.status(500).json({ success: false, message: "Unable to delete crop." });
  }
});

router.get("/users", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const filter = {};
    if (["user", "operator", "admin"].includes(String(req.query.role))) filter.role = String(req.query.role);
    const users = await mongoose.connection.db.collection("user")
      .find(filter, { projection: { name: 1, email: 1, role: 1, district: 1, phone: 1, farmName: 1, isVerified: 1, createdAt: 1, image: 1 } })
      .sort({ createdAt: -1 }).limit(300).toArray();
    return res.json({ success: true, data: users });
  } catch (error) {
    console.error("Admin users error:", error);
    return res.status(500).json({ success: false, message: "Unable to load users." });
  }
});

router.patch("/users/:id/verify", verifyToken, verifyAdmin, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid user ID." });
    if (typeof req.body?.isVerified !== "boolean") return res.status(400).json({ success: false, message: "isVerified must be true or false." });
    const result = await mongoose.connection.db.collection("user").updateOne(
      { _id: new ObjectId(req.params.id), role: "operator" },
      { $set: { isVerified: req.body.isVerified, updatedAt: new Date() } }
    );
    if (!result.matchedCount) return res.status(404).json({ success: false, message: "Farmer Group account not found." });
    return res.json({ success: true, message: req.body.isVerified ? "Farmer Group verified." : "Farmer Group verification revoked." });
  } catch (error) {
    console.error("Admin user verification error:", error);
    return res.status(500).json({ success: false, message: "Unable to update verification." });
  }
});

router.get("/payments", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const filter = {};
    if (req.query.status && req.query.status !== "all") filter.status = String(req.query.status);
    const [payments, revenueResult] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).limit(300).lean(),
      Payment.aggregate([{ $match: { status: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]),
    ]);
    const orderIds = payments.map((item) => item.orderId).filter(Boolean);
    const buyerIds = payments.map((item) => item.buyerId).filter(Boolean);
    const [orders, buyers] = await Promise.all([
      Order.find({ _id: { $in: orderIds } }).select("orderNumber buyerName buyerEmail operatorName batchTitle cropName").lean(),
      mongoose.connection.db.collection("user").find({ _id: { $in: buyerIds } }, { projection: { name: 1, email: 1 } }).toArray(),
    ]);
    const orderMap = new Map(orders.map((item) => [String(item._id), item]));
    const buyerMap = new Map(buyers.map((item) => [String(item._id), item]));
    const data = payments.map((payment) => {
      const order = orderMap.get(String(payment.orderId)) || {};
      const buyer = buyerMap.get(String(payment.buyerId)) || {};
      return { ...payment, buyerName: buyer.name || order.buyerName || "Buyer", buyerEmail: buyer.email || order.buyerEmail || "", orderNumber: order.orderNumber || "", batchTitle: order.batchTitle || "", cropName: order.cropName || "", operatorName: order.operatorName || "" };
    });
    return res.json({ success: true, data, summary: { validRevenue: revenueResult[0]?.total || 0, validPayments: revenueResult[0]?.count || 0 } });
  } catch (error) {
    console.error("Admin payments error:", error);
    return res.status(500).json({ success: false, message: "Unable to load payment transactions." });
  }
});

export default router;
