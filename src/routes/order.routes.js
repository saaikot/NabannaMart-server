import express from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import Batch from "../models/Batch.js";
import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import { verifyToken, verifyUser, verifyOperatorAccount } from "../middlewares/auth.middleware.js";

const router = express.Router();

router.get("/operator", verifyToken, verifyOperatorAccount, async (req, res) => {
  try {
    const orders = await Order.find({ operatorId: req.user.id }).sort({ createdAt: -1 }).select("-__v").lean();
    return res.json({ success: true, data: orders });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to load operator orders." });
  }
});

router.patch("/:id/status", verifyToken, verifyOperatorAccount, async (req, res) => {
  try {
    if (!req.user.isVerified) return res.status(403).json({ success: false, message: "Verified operator access required." });
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid order ID." });
    const { status } = req.body;
    const transitions = {
      pending: ["confirmed", "cancelled"],
      confirmed: ["processing", "cancelled"],
      processing: ["completed", "cancelled"],
    };
    const order = await Order.findOne({ _id: req.params.id, operatorId: req.user.id });
    if (!order) return res.status(404).json({ success: false, message: "Order not found in your account." });
    if (!transitions[order.status]?.includes(status)) {
      return res.status(400).json({ success: false, message: "This order status transition is not allowed." });
    }
    if (status === "confirmed" && order.paymentStatus !== "paid") {
      return res.status(409).json({
        success: false,
        message: "This order must be paid before it can be confirmed for fulfilment.",
      });
    }
    if (status === "cancelled") {
      const wasPaid = order.paymentStatus === "paid" || order.paymentStatus === "refund_pending";
      const cancelledOrder = await Order.findOneAndUpdate(
        { _id: order._id, operatorId: req.user.id, status: order.status, paymentStatus: order.paymentStatus },
        { $set: { status: "cancelled", ...(wasPaid ? { paymentStatus: "refund_pending" } : {}) } },
        { new: true, runValidators: true }
      );
      if (!cancelledOrder) {
        return res.status(409).json({ success: false, message: "The order changed. Refresh and try again." });
      }

      if (wasPaid) {
        await Payment.updateMany(
          { orderId: cancelledOrder._id, status: "paid" },
          { $set: { status: "refund_pending", gatewayResponse: { notice: "Order cancelled by operator. Refund must be processed and confirmed by the administrator." } } }
        );
      }

      const batch = await Batch.findOneAndUpdate(
        { _id: cancelledOrder.batchId },
        { $inc: { availableQuantity: cancelledOrder.quantity } },
        { new: true }
      );
      if (batch) {
        const nextStatus = batch.harvestDate < new Date()
          ? "expired"
          : batch.availableQuantity === 0
            ? "sold_out"
            : "available";
        await Batch.updateOne({ _id: batch._id }, { $set: { status: nextStatus } });
      }
      return res.json({
        success: true,
        message: wasPaid
          ? "Order cancelled. Payment is marked refund pending; an administrator must complete the refund."
          : "Order cancelled and reserved stock released.",
        data: cancelledOrder,
      });
    }

    const updatedOrder = await Order.findOneAndUpdate(
      { _id: order._id, operatorId: req.user.id, status: order.status },
      { $set: { status } },
      { new: true, runValidators: true }
    );
    if (!updatedOrder) {
      return res.status(409).json({ success: false, message: "The order changed. Refresh and try again." });
    }
    return res.json({ success: true, message: "Order status updated.", data: updatedOrder });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to update order status." });
  }
});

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
      const restoredBatch = await Batch.findOneAndUpdate(
        { _id: reservedBatch._id },
        { $inc: { availableQuantity: reservedQuantity } },
        { new: true }
      ).catch(() => null);
      if (restoredBatch) {
        const restoredStatus = restoredBatch.harvestDate < new Date()
          ? "expired"
          : restoredBatch.availableQuantity === 0
            ? "sold_out"
            : "available";
        await Batch.updateOne(
          { _id: restoredBatch._id },
          { $set: { status: restoredStatus } }
        ).catch(() => {});
      }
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
