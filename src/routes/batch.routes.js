import express from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import Batch from "../models/Batch.js";
import Crop from "../models/Crop.js";
import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import { verifyToken, verifyOperatorAccount } from "../middlewares/auth.middleware.js";

const router = express.Router();
const PAGE_SIZE = 9;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

router.get("/", async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const filter = { status: "available", availableQuantity: { $gt: 0 }, harvestDate: { $gte: new Date() } };

    if (req.query.category && req.query.category !== "all") {
      filter.cropCategory = String(req.query.category);
    }

    if (req.query.district) {
      filter.district = new RegExp(escapeRegex(String(req.query.district).trim()), "i");
    }

    if (req.query.search && String(req.query.search).trim()) {
      const term = new RegExp(escapeRegex(String(req.query.search).trim()), "i");
      filter.$or = [
        { title: term },
        { cropName: term },
        { description: term },
        { district: term },
      ];
    }

    if (req.query.organic === "true") filter.isOrganic = true;

    const sortOptions = {
      newest: { createdAt: -1 },
      price_asc: { price: 1, createdAt: -1 },
      price_desc: { price: -1, createdAt: -1 },
      harvest_soonest: { harvestDate: 1, createdAt: -1 },
    };
    const sort = sortOptions[String(req.query.sort)] || sortOptions.newest;

    const [items, total] = await Promise.all([
      Batch.find(filter)
        .sort(sort)
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .select("-__v")
        .lean(),
      Batch.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      pagination: {
        page,
        limit: PAGE_SIZE,
        total,
        totalPages: Math.ceil(total / PAGE_SIZE),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load batches." });
  }
});

router.get("/mine", verifyToken, verifyOperatorAccount, async (req, res) => {
  try {
    const items = await Batch.find({ operatorId: req.user.id }).sort({ createdAt: -1 }).select("-__v").lean();
    res.json({ success: true, data: items });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load your batches." });
  }
});

router.get("/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid batch ID." });
    }

    const batch = await Batch.findById(req.params.id).select("-__v").lean();
    if (!batch) {
      return res.status(404).json({ success: false, message: "Batch not found." });
    }

    res.json({ success: true, data: batch });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load batch." });
  }
});

router.patch("/:id", verifyToken, verifyOperatorAccount, async (req, res) => {
  try {
    if (!req.user.isVerified) {
      return res.status(403).json({ success: false, message: "Your operator account must be verified." });
    }
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid batch ID." });
    }
    const batch = await Batch.findOne({ _id: req.params.id, operatorId: req.user.id });
    if (!batch) return res.status(404).json({ success: false, message: "Batch not found in your account." });
    if (batch.status !== "available") {
      return res.status(409).json({ success: false, message: "Only open batches can be edited." });
    }

    const { cropId, title, description, price, quantity, minOrderKg = 1, deliveryCharge = 0, harvestDate, isOrganic } = req.body;
    if (
      typeof title !== "string" || !title.trim() || title.trim().length > 120 ||
      typeof description !== "string" || !description.trim() || description.trim().length > 1000 ||
      !Number.isFinite(Number(price)) || Number(price) <= 0 ||
      !Number.isInteger(Number(quantity)) || Number(quantity) < 1 ||
      !Number.isInteger(Number(minOrderKg)) || Number(minOrderKg) < 1 || Number(minOrderKg) > Number(quantity) ||
      !Number.isFinite(Number(deliveryCharge)) || Number(deliveryCharge) < 0 ||
      !harvestDate || !Number.isFinite(new Date(harvestDate).getTime()) ||
      typeof isOrganic !== "boolean"
    ) {
      return res.status(400).json({ success: false, message: "Please provide valid batch details." });
    }

    const soldQuantity = batch.quantity - batch.availableQuantity;
    if (Number(quantity) < soldQuantity) {
      return res.status(400).json({ success: false, message: "Total quantity cannot be lower than the quantity already ordered." });
    }

    if (cropId && String(cropId) !== String(batch.crop)) {
      if (!ObjectId.isValid(String(cropId))) return res.status(400).json({ success: false, message: "Invalid crop." });
      const crop = await Crop.findOne({ _id: cropId, isActive: true }).lean();
      if (!crop) return res.status(400).json({ success: false, message: "Selected crop is unavailable." });
      batch.crop = crop._id;
      batch.cropName = crop.name;
      batch.cropCategory = crop.category;
      batch.unit = crop.unit || "kg";
    }

    batch.title = title.trim();
    batch.description = description.trim();
    batch.price = Number(price);
    batch.minOrderKg = Number(minOrderKg);
    batch.deliveryCharge = Number(deliveryCharge);
    batch.quantity = Number(quantity);
    batch.availableQuantity = Number(quantity) - soldQuantity;
    batch.harvestDate = new Date(harvestDate);
    batch.isOrganic = isOrganic;
    batch.status = batch.availableQuantity === 0 ? "sold_out" : (batch.harvestDate < new Date() ? "expired" : "available");
    await batch.save();
    return res.json({ success: true, message: "Batch updated successfully.", data: batch });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to update batch." });
  }
});

router.patch("/:id/status", verifyToken, verifyOperatorAccount, async (req, res) => {
  const session = await mongoose.startSession();
  try {
    if (req.user.isVerified !== true) {
      return res.status(403).json({ success: false, message: "Verified operator access required." });
    }
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid batch ID." });
    }

    const { status } = req.body;
    const allowed = {
      available: ["dispatched", "cancelled"],
      dispatched: ["delivered"],
    };
    let outcome = null;

    await session.withTransaction(async () => {
      const batch = await Batch.findOne({
        _id: req.params.id,
        operatorId: req.user.id,
      }).session(session);

      if (!batch) {
        outcome = { type: "not_found" };
        return;
      }
      if (!allowed[batch.status]?.includes(status)) {
        outcome = { type: "invalid_transition" };
        return;
      }

      const updatedBatch = await Batch.findOneAndUpdate(
        { _id: batch._id, operatorId: req.user.id, status: batch.status },
        { $set: { status } },
        { new: true, session, runValidators: true }
      );
      if (!updatedBatch) {
        outcome = { type: "conflict" };
        return;
      }

      if (status === "dispatched") {
        await Order.updateMany(
          { batchId: batch._id, status: "open", paymentStatus: "paid" },
          { $set: { status: "dispatched" } },
          { session }
        );
        await Order.updateMany(
          { batchId: batch._id, status: "open", paymentStatus: { $ne: "paid" } },
          { $set: { status: "cancelled" } },
          { session }
        );
      } else if (status === "delivered") {
        await Order.updateMany(
          { batchId: batch._id, status: "dispatched" },
          { $set: { status: "delivered" } },
          { session }
        );
      } else if (status === "cancelled") {
        await Order.updateMany(
          { batchId: batch._id, status: { $in: ["open", "dispatched"] }, paymentStatus: { $ne: "paid" } },
          { $set: { status: "cancelled" } },
          { session }
        );
        await Order.updateMany(
          { batchId: batch._id, status: { $in: ["open", "dispatched"] }, paymentStatus: "paid" },
          { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
          { session }
        );
        await Payment.updateMany(
          { orderId: { $in: await Order.find({ batchId: batch._id }).distinct("_id").session(session) }, status: "paid" },
          {
            $set: {
              status: "refund_pending",
              gatewayResponse: { notice: "Harvest batch cancelled by its owner. Refund must be processed by an administrator." },
            },
          },
          { session }
        );
      }

      outcome = { type: "updated", data: updatedBatch };
    });

    if (outcome?.type === "not_found") {
      return res.status(404).json({ success: false, message: "Batch not found in your account." });
    }
    if (outcome?.type === "invalid_transition") {
      return res.status(409).json({ success: false, message: "This batch status transition is not allowed." });
    }
    if (outcome?.type === "conflict") {
      return res.status(409).json({ success: false, message: "The batch changed. Refresh and try again." });
    }
    return res.json({ success: true, message: "Batch status and related orders updated.", data: outcome.data });
  } catch (error) {
    console.error("Batch status update failed:", error.message);
    return res.status(500).json({ success: false, message: "Unable to update batch status." });
  } finally {
    await session.endSession();
  }
});

router.delete("/:id", verifyToken, verifyOperatorAccount, async (req, res) => {
  try {
    if (req.user.isVerified !== true) {
      return res.status(403).json({ success: false, message: "Verified operator access required." });
    }
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid batch ID." });
    }

    const batch = await Batch.findOne({
      _id: req.params.id,
      operatorId: req.user.id,
    });
    if (!batch) {
      return res.status(404).json({ success: false, message: "Batch not found in your account." });
    }

    const hasConfirmedOrders = await Order.exists({
      batchId: batch._id,
      $or: [{ paymentStatus: "paid" }, { paymentStatus: "refund_pending" }, { inventoryReserved: true }],
    });
    if (hasConfirmedOrders) {
      return res.status(409).json({
        success: false,
        message: "This batch has confirmed or reserved orders and cannot be deleted.",
      });
    }

    await Batch.deleteOne({ _id: batch._id, operatorId: req.user.id });
    return res.json({ success: true, message: "Batch deleted successfully." });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to delete batch." });
  }
});

router.post("/", verifyToken, verifyOperatorAccount, async (req, res) => {
  try {
    if (req.user.isVerified !== true) {
      return res.status(403).json({
        success: false,
        message: "Your operator account must be verified before creating batches.",
      });
    }

    const {
      cropId,
      title,
      description,
      price,
      quantity,
      harvestDate,
      minOrderKg = 1,
      deliveryCharge = 0,
      isOrganic = false,
    } = req.body;

    if (
      !ObjectId.isValid(String(cropId || "")) ||
      typeof title !== "string" ||
      !title.trim() ||
      typeof description !== "string" ||
      !description.trim() ||
      !Number.isFinite(Number(price)) ||
      Number(price) <= 0 ||
      !Number.isInteger(Number(quantity)) ||
      Number(quantity) < 1 ||
      !Number.isInteger(Number(minOrderKg)) || Number(minOrderKg) < 1 || Number(minOrderKg) > Number(quantity) ||
      !Number.isFinite(Number(deliveryCharge)) || Number(deliveryCharge) < 0 ||
      !harvestDate ||
      !Number.isFinite(new Date(harvestDate).getTime()) ||
      typeof isOrganic !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide valid crop, title, description, price, quantity and harvest date.",
      });
    }

    const crop = await Crop.findOne({ _id: cropId, isActive: true }).lean();
    if (!crop) {
      return res.status(400).json({ success: false, message: "Selected crop is unavailable." });
    }

    const database = mongoose.connection.db;
    const operator = await database.collection("user").findOne(
      { _id: new ObjectId(req.user.id) },
      { projection: { name: 1, fullName: 1, district: 1 } }
    );

    if (!operator) {
      return res.status(401).json({ success: false, message: "Operator account was not found." });
    }

    const district = typeof operator.district === "string" ? operator.district.trim() : "";
    if (!district) {
      return res.status(400).json({
        success: false,
        message: "Add your district to your profile before creating a batch.",
      });
    }

    const batch = await Batch.create({
      crop: crop._id,
      cropName: crop.name,
      cropCategory: crop.category,
      title: title.trim(),
      description: description.trim(),
      operatorId: new mongoose.Types.ObjectId(req.user.id),
      operatorName: operator.name || operator.fullName || "Verified farmer",
      district,
      price: Number(price),
      minOrderKg: Number(minOrderKg),
      deliveryCharge: Number(deliveryCharge),
      quantity: Number(quantity),
      availableQuantity: Number(quantity),
      unit: crop.unit || "kg",
      harvestDate: new Date(harvestDate),
      isOrganic,
    });

    res.status(201).json({
      success: true,
      message: "Batch created successfully.",
      data: batch,
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to create batch." });
  }
});

export default router;
