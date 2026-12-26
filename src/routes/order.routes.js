
import express from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import Batch from "../models/Batch.js";
import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import {
  verifyToken,
  verifyUser,
  verifyOperatorAccount,
} from "../middlewares/auth.middleware.js";

const router = express.Router();

router.get(
  "/operator",
  verifyToken,
  verifyOperatorAccount,
  async (req, res) => {
    try {
      const orders = await Order.find({ operatorId: req.user.id })
        .sort({ createdAt: -1 })
        .select("-__v")
        .lean();

      return res.json({ success: true, data: orders });
    } catch {
      return res.status(500).json({
        success: false,
        message: "Unable to load operator orders.",
      });
    }
  }
);

router.patch(
  "/:id/status",
  verifyToken,
  verifyOperatorAccount,
  async (req, res) => {
    const session = await mongoose.startSession();

    try {
      if (!req.user.isVerified) {
        return res.status(403).json({
          success: false,
          message: "Verified operator access required.",
        });
      }

      if (!ObjectId.isValid(req.params.id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
      }

      const { status } = req.body;

      const transitions = {
        open: ["dispatched", "cancelled"],
        dispatched: ["delivered"],
        // Preserve existing orders created under the previous lifecycle.
        pending: ["confirmed", "cancelled"],
        confirmed: ["processing", "cancelled"],
        processing: ["completed"],
      };

      let outcome = null;

      await session.withTransaction(async () => {
        outcome = null;

        const order = await Order.findOne({
          _id: req.params.id,
          operatorId: req.user.id,
        }).session(session);

        if (!order) {
          outcome = { type: "not_found" };
          return;
        }

        if (!transitions[order.status]?.includes(status)) {
          outcome = { type: "invalid_transition" };
          return;
        }

        if (["dispatched", "confirmed"].includes(status) && order.paymentStatus !== "paid") {
          outcome = { type: "unpaid" };
          return;
        }

        if (status === "cancelled") {
          const wasPaid =
            order.paymentStatus === "paid" ||
            order.paymentStatus === "refund_pending";
          const hadReservedStock = order.inventoryReserved !== false;

          const cancelledOrder = await Order.findOneAndUpdate(
            {
              _id: order._id,
              operatorId: req.user.id,
              status: order.status,
              paymentStatus: order.paymentStatus,
            },
            {
              $set: {
                status: "cancelled",
                inventoryReserved: false,
                ...(wasPaid
                  ? { paymentStatus: "refund_pending" }
                  : {}),
              },
            },
            {
              new: true,
              runValidators: true,
              session,
            }
          );

          if (!cancelledOrder) {
            outcome = { type: "conflict" };
            return;
          }

          if (wasPaid) {
            await Payment.updateMany(
              {
                orderId: cancelledOrder._id,
                status: "paid",
              },
              {
                $set: {
                  status: "refund_pending",
                  gatewayResponse: {
                    notice:
                      "Order cancelled by operator. Refund must be processed and confirmed by the administrator.",
                  },
                },
              },
              { session }
            );
          }

          if (hadReservedStock) {
            const batch = await Batch.findOneAndUpdate(
              { _id: cancelledOrder.batchId },
              {
                $inc: {
                  availableQuantity: cancelledOrder.quantity,
                },
              },
              {
                new: true,
                session,
              }
            );

            if (!batch) {
              throw new Error(
                "Batch not found while restoring cancelled order stock."
              );
            }

            const nextStatus =
              batch.harvestDate < new Date()
                ? "expired"
                : batch.availableQuantity === 0
                  ? "sold_out"
                  : "available";

            await Batch.updateOne(
              { _id: batch._id },
              { $set: { status: nextStatus } },
              { session }
            );
          }

          outcome = {
            type: "cancelled",
            data: cancelledOrder,
            wasPaid,
            hadReservedStock,
          };

          return;
        }

        const updatedOrder = await Order.findOneAndUpdate(
          {
            _id: order._id,
            operatorId: req.user.id,
            status: order.status,
          },
          { $set: { status } },
          {
            new: true,
            runValidators: true,
            session,
          }
        );

        if (!updatedOrder) {
          outcome = { type: "conflict" };
          return;
        }

        outcome = {
          type: "updated",
          data: updatedOrder,
        };
      });

      if (outcome?.type === "not_found") {
        return res.status(404).json({
          success: false,
          message: "Order not found in your account.",
        });
      }

      if (outcome?.type === "invalid_transition") {
        return res.status(400).json({
          success: false,
          message: "This order status transition is not allowed.",
        });
      }

      if (outcome?.type === "unpaid") {
        return res.status(409).json({
          success: false,
          message:
            "This order must be paid before fulfilment can proceed.",
        });
      }

      if (outcome?.type === "conflict") {
        return res.status(409).json({
          success: false,
          message: "The order changed. Refresh and try again.",
        });
      }

      if (outcome?.type === "cancelled") {
        return res.json({
          success: true,
          message: outcome.wasPaid
            ? "Order cancelled. Payment is marked refund pending; an administrator must complete the refund."
            : outcome.hadReservedStock
            ? "Order cancelled and reserved stock released."
            : "Order cancelled. No stock had been reserved.",
          data: outcome.data,
        });
      }

      if (outcome?.type === "updated") {
        return res.json({
          success: true,
          message: "Order status updated.",
          data: outcome.data,
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to update order status.",
      });
    } catch (error) {
      console.error("Order status update failed:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to update order status.",
      });
    } finally {
      await session.endSession();
    }
  }
);

router.post("/", verifyToken, verifyUser, async (req, res) => {
  const session = await mongoose.startSession();

  try {
    const quantity = Number(req.body.quantity);
    const { batchId, deliveryAddress, phone } = req.body;

    const cleanAddress =
      typeof deliveryAddress === "string"
        ? deliveryAddress.trim()
        : "";

    const cleanPhone =
      typeof phone === "string" ? phone.trim() : "";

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
        message:
          "Provide a valid batch, whole-number quantity, phone number and delivery address.",
      });
    }

    const buyer = await mongoose.connection.db
      .collection("user")
      .findOne(
        { _id: new ObjectId(req.user.id) },
        { projection: { name: 1, phone: 1 } }
      );

    if (!buyer) {
      return res.status(401).json({
        success: false,
        message: "Buyer account was not found.",
      });
    }

    let outcome = null;

    await session.withTransaction(async () => {
      outcome = null;

      const batch = await Batch.findOne({
        _id: new ObjectId(batchId),
        status: "available",
        availableQuantity: { $gte: quantity },
        harvestDate: { $gte: new Date() },
      }).session(session);

      if (!batch) {
        outcome = { type: "unavailable" };
        return;
      }

      if (quantity < (batch.minOrderKg || 1)) {
        outcome = { type: "below_minimum", minimum: batch.minOrderKg || 1 };
        return;
      }

      const [order] = await Order.create(
        [
          {
            orderNumber: `NM-${Date.now()}-${Math.floor(
              Math.random() * 900 + 100
            )}`,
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
            deliveryCharge: batch.deliveryCharge || 0,
            totalAmount: Number(
              (batch.price * quantity + (batch.deliveryCharge || 0)).toFixed(2)
            ),
            inventoryReserved: false,
            status: "open",
          },
        ],
        { session }
      );

      outcome = {
        type: "created",
        data: order,
      };
    });

    if (outcome?.type === "below_minimum") {
      return res.status(400).json({
        success: false,
        message: `The minimum order for this batch is ${outcome.minimum} units.`,
      });
    }

    if (outcome?.type === "unavailable") {
      const currentBatch = await Batch.findById(batchId)
        .select("status availableQuantity harvestDate")
        .lean();

      let message =
        "This batch is no longer available. Refresh the marketplace and choose another batch.";

      if (
        currentBatch &&
        new Date(currentBatch.harvestDate).getTime() < Date.now()
      ) {
        message =
          "This batch has passed its harvest date and can no longer be ordered.";
      } else if (
        currentBatch &&
        currentBatch.status === "sold_out"
      ) {
        message = "This batch has sold out.";
      } else if (
        currentBatch &&
        currentBatch.availableQuantity < quantity
      ) {
        message =
          "Only " +
          currentBatch.availableQuantity +
          " units remain. Please reduce your quantity.";
      }

      return res.status(409).json({
        success: false,
        message,
      });
    }

    if (outcome?.type !== "created") {
      return res.status(500).json({
        success: false,
        message: "Unable to place your order. Please try again.",
      });
    }

    return res.status(201).json({
      success: true,
      message:
        "Order placed. Complete payment when the payment service is enabled.",
      data: outcome.data,
    });
  } catch (error) {
    console.error("Order creation failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to place your order. Please try again.",
    });
  } finally {
    await session.endSession();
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
    return res.status(500).json({
      success: false,
      message: "Unable to load your orders.",
    });
  }
});

export default router;
