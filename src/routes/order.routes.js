import express from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import Batch from "../models/Batch.js";
import Order from "../models/Order.js";
import { verifyToken, verifyUser } from "../middlewares/auth.middleware.js";

const router = express.Router();

router.post("/", verifyToken, verifyUser, async (req, res) => {
  let reservedBatch = null;
  let reservedQuantity = 0;

  try {
    const quantity = Number(req.body.quantity);
    const { batchId, deliveryAddress, phone } = req.body;
    const cleanAddress = typeof deliveryAddress === "string" ? deliveryAddress.trim() : "";
    const cleanPhone = typeof phone === "string" ? phone.trim() : "";

    if (
      !ObjectId.isValid(String(batchId || "")) ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      cleanAddress.length < 10 ||
      cleanAddress.length > 500 ||
      cleanPhone.length < 7 ||
      cleanPhone.length > 24
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid batch, whole-number quantity, phone number and delivery address.",
      });
    }

    const buyer = await mongoose.connection.db.collection("user").findOne(
      { _id: new ObjectId(req.user.id) },
      { projection: { name: 1, phone: 1 } }
    );
    if (!buyer) {
      return res.status(401).json({ success: false, message: "Buyer account was not found." });
    }

    const batch = await Batch.findOneAndUpdate(
      {
        _id: batchId,
        status: "available",
        availableQuantity: { $gte: quantity },
        harvestDate: { $gte: new Date() },
      },
      { $inc: { availableQuantity: -quantity } },
      { new: true }
    );

    if (!batch) {
      const currentBatch = await Batch.findById(batchId).select("status availableQuantity harvestDate").lean();
      let message = "This batch is no longer available. Refresh the marketplace and choose another batch.";
      if (currentBatch && new Date(currentBatch.harvestDate).getTime() < Date.now()) {
        message = "This batch has passed its harvest date and can no longer be ordered.";
      } else if (currentBatch && currentBatch.status === "sold_out") {
        message = "This batch has sold out.";
      } else if (currentBatch && currentBatch.availableQuantity < quantity) {
        message = "Only " + currentBatch.availableQuantity + " units remain. Please reduce your quantity.";
      }
      return res.status(409).json({ success: false, message });
    }

    reservedBatch = batch;
    reservedQuantity = quantity;

    if (batch.availableQuantity === 0) {
      await Batch.updateOne({ _id: batch._id, availableQuantity: 0 }, { $set: { status: "sold_out" } });
    }

    const order = await Order.create({
      orderNumber: `NM-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`,
      buyerId: new mongoose.Types.ObjectId(req.user.id),
      buyerName: buyer.name || "NabannaMart Buyer",
      buyerEmail: req.user.email,
      buyerPhone: cleanPhone,
      deliveryAddress: cleanAddress,
      batchId: batch._id,
      batchTitle: batch.title,
      cropName: batch.cropName,
      operatorId: batch.operatorId,
      operatorName: batch.operatorName,
      district: batch.district,
      quantity,
      unit: batch.unit,
      unitPrice: batch.price,
      totalAmount: Number((batch.price * quantity).toFixed(2)),
    });

    return res.status(201).json({
      success: true,
      message: "Order placed. Complete payment when the payment service is enabled.",
      data: order,
    });
  } catch (error) {
    if (reservedBatch && reservedQuantity) {
      await Batch.updateOne(
        { _id: reservedBatch._id },
        { $inc: { availableQuantity: reservedQuantity }, $set: { status: "available" } }
      ).catch(() => {});
    }
    return res.status(500).json({ success: false, message: "Unable to place your order. Please try again." });
  }
});

router.get("/my", verifyToken, verifyUser, async (req, res) => {
  try {
    const orders = await Order.find({ buyerId: req.user.id })
      .sort({ createdAt: -1 })
      .select("-__v")
      .lean();
    return res.json({ success: true, data: orders });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to load your orders." });
  }
});

export default router;
