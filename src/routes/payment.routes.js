
import express from "express";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import Order from "../models/Order.js";
import Batch from "../models/Batch.js";
import Payment from "../models/Payment.js";
import { verifyToken, verifyUser } from "../middlewares/auth.middleware.js";

const router = express.Router();

const getGatewayConfig = () => {
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;
  const apiUrl = process.env.SERVER_PUBLIC_URL;
  const clientUrl = process.env.CLIENT_URL;

  if (!storeId || !storePassword || !apiUrl || !clientUrl) {
    return null;
  }

  const live = process.env.SSLCOMMERZ_IS_LIVE === "true";

  return {
    storeId,
    storePassword,
    apiUrl: live
      ? "https://securepay.sslcommerz.com"
      : "https://sandbox.sslcommerz.com",
    live,
    serverUrl: apiUrl.replace(/\/$/, ""),
    clientUrl: clientUrl.replace(/\/$/, ""),
  };
};

const validateGatewayTransaction = async (valId, config) => {
  const params = new URLSearchParams({
    val_id: valId,
    store_id: config.storeId,
    store_passwd: config.storePassword,
    format: "json",
  });

  const response = await fetch(
    `${config.apiUrl}/validator/api/validationserverAPI.php?${params}`
  );

  if (!response.ok) {
    throw new Error("Payment validation service is unavailable.");
  }

  return response.json();
};

const processVerifiedPayment = async (payload, config) => {
  const transactionId = String(payload.tran_id || "");
  const valId = String(payload.val_id || "");

  if (!transactionId || !valId) {
    return {
      ok: false,
      reason: "Missing transaction validation details.",
    };
  }

  const payment = await Payment.findOne({ transactionId });

  if (!payment) {
    return {
      ok: false,
      reason: "Payment record not found.",
    };
  }

  if (payment.status === "paid") {
    return { ok: true, payment };
  }

  const validation = await validateGatewayTransaction(valId, config);

  const valid =
    ["VALID", "VALIDATED"].includes(validation.status) &&
    validation.tran_id === payment.transactionId &&
    validation.val_id === valId &&
    validation.value_a === String(payment.orderId) &&
    validation.currency === payment.currency &&
    Number(validation.amount).toFixed(2) ===
      Number(payment.amount).toFixed(2);

  const session = await mongoose.startSession();

  try {
    let outcome = null;

    await session.withTransaction(async () => {
      outcome = null;

      const currentPayment = await Payment.findOne({
        transactionId,
      }).session(session);

      if (!currentPayment) {
        outcome = { type: "missing" };
        return;
      }

      if (currentPayment.status === "paid") {
        outcome = { type: "paid", payment: currentPayment };
        return;
      }

      if (
        ["refunded", "refund_pending"].includes(currentPayment.status)
      ) {
        outcome = { type: "refund_pending" };
        return;
      }

      if (!valid || String(validation.risk_level) === "1") {
        const reviewPayment = await Payment.findOneAndUpdate(
          {
            _id: currentPayment._id,
            status: {
              $nin: ["paid", "refund_pending", "refunded"],
            },
          },
          {
            $set: {
              status: "review",
              validationId: valId,
              gatewayResponse: validation,
            },
          },
          {
            new: true,
            session,
          }
        );

        outcome = {
          type: "review",
          reason: !valid
            ? "Gateway validation did not match this order."
            : "Payment requires manual risk review.",
          payment: reviewPayment,
        };
        return;
      }

      const order = await Order.findOne({
        _id: currentPayment.orderId,
      }).session(session);

      if (!order) {
        throw new Error("Payment order was not found.");
      }

      const paymentDetails = {
        validationId: valId,
        gatewayTransactionId: validation.bank_tran_id || "",
        gatewayResponse: validation,
        paidAt: new Date(),
      };

      if (order.status === "cancelled") {
        await Order.updateOne(
          {
            _id: order._id,
            status: "cancelled",
            paymentStatus: {
              $in: ["unpaid", "pending", "failed", "refund_pending"],
            },
          },
          {
            $set: { paymentStatus: "refund_pending" },
          },
          { session }
        );

        const updatedPayment = await Payment.findOneAndUpdate(
          {
            _id: currentPayment._id,
            status: {
              $nin: ["paid", "refunded"],
            },
          },
          {
            $set: {
              ...paymentDetails,
              status: "refund_pending",
              gatewayResponse: {
                ...validation,
                notice:
                  "Gateway payment arrived after order cancellation. Refund processing is required.",
              },
            },
          },
          {
            new: true,
            session,
          }
        );

        if (!updatedPayment) {
          throw new Error("Unable to update cancelled order payment.");
        }

        outcome = { type: "refund_pending" };
        return;
      }

      if (order.inventoryReserved === false) {
        const batch = await Batch.findOneAndUpdate(
          {
            _id: order.batchId,
            status: "available",
            availableQuantity: { $gte: order.quantity },
            harvestDate: { $gte: new Date() },
          },
          { $inc: { availableQuantity: -order.quantity } },
          { new: true, session }
        );

        if (!batch) {
          await Order.updateOne(
            {
              _id: order._id,
              status: { $ne: "cancelled" },
              paymentStatus: { $in: ["unpaid", "pending", "failed"] },
            },
            {
              $set: {
                status: "cancelled",
                paymentStatus: "refund_pending",
                inventoryReserved: false,
              },
            },
            { session }
          );
          await Payment.updateOne(
            { _id: currentPayment._id },
            {
              $set: {
                status: "refund_pending",
                ...paymentDetails,
                gatewayResponse: {
                  ...validation,
                  notice: "Payment was validated but stock was no longer available. Refund is required.",
                },
              },
            },
            { session }
          );
          outcome = { type: "refund_pending" };
          return;
        }

        if (batch.availableQuantity === 0) {
          await Batch.updateOne(
            { _id: batch._id, availableQuantity: 0 },
            { $set: { status: "sold_out" } },
            { session }
          );
        }
      }

      const orderUpdate = await Order.updateOne(
        {
          _id: order._id,
          status: { $ne: "cancelled" },
          paymentStatus: { $in: ["unpaid", "pending", "failed"] },
        },
        {
          $set: {
            paymentStatus: "paid",
            inventoryReserved: true,
          },
        },
        { session }
      );

      if (orderUpdate.modifiedCount !== 1) {
        throw new Error("Order payment state changed during validation.");
      }

      const updatedPayment = await Payment.findOneAndUpdate(
        {
          _id: currentPayment._id,
          status: {
            $nin: ["paid", "refund_pending", "refunded"],
          },
        },
        {
          $set: {
            ...paymentDetails,
            status: "paid",
          },
        },
        {
          new: true,
          session,
        }
      );

      if (!updatedPayment) {
        throw new Error("Unable to finalize payment record.");
      }

      outcome = {
        type: "paid",
        payment: updatedPayment,
      };
    });

    if (outcome?.type === "paid") {
      return { ok: true, payment: outcome.payment };
    }

    if (outcome?.type === "refund_pending") {
      return {
        ok: false,
        reason:
          "Payment received after cancellation; refund is pending.",
      };
    }

    if (outcome?.type === "review") {
      return {
        ok: false,
        reason: outcome.reason,
      };
    }

    return {
      ok: false,
      reason: "Payment could not be finalized.",
    };
  } finally {
    await session.endSession();
  }
};

const redirectToOrders = (config, status, transactionId = "") => {
  const query = new URLSearchParams({ payment: status });

  if (transactionId) {
    query.set("transaction", transactionId);
  }

  return `${config.clientUrl}/dashboard/orders?${query.toString()}`;
};

router.post("/initiate", verifyToken, verifyUser, async (req, res) => {
  let paymentRecord = null;

  try {
    const config = getGatewayConfig();

    if (!config) {
      return res.status(503).json({
        success: false,
        message:
          "SSLCommerz is not configured. Add the server credentials and public API URL.",
      });
    }

    const { orderId } = req.body;

    if (!mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({
        success: false,
        message: "A valid order ID is required.",
      });
    }

    const order = await Order.findOne({
      _id: orderId,
      buyerId: req.user.id,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found.",
      });
    }

    if (order.paymentStatus === "paid") {
      return res.status(409).json({
        success: false,
        message: "This order has already been paid.",
      });
    }

    if (order.status === "cancelled") {
      return res.status(409).json({
        success: false,
        message: "Cancelled orders cannot be paid.",
      });
    }

    const restrictedPayment = await Payment.findOne({
      orderId: order._id,
      status: { $in: ["review", "refund_pending", "refunded"] },
    }).select("_id status");

    if (restrictedPayment) {
      return res.status(409).json({
        success: false,
        message:
          restrictedPayment.status === "review"
            ? "This order has a payment under manual review. Contact support before retrying."
            : "This order has a refund record and cannot be paid again.",
      });
    }

    if (order.totalAmount < 10 || order.totalAmount > 500000) {
      return res.status(400).json({
        success: false,
        message:
          "SSLCommerz supports transaction amounts from BDT 10 to BDT 500,000.",
      });
    }

    const transactionId = `NM-${Date.now()}-${randomUUID().slice(0, 8)}`;

    paymentRecord = await Payment.create({
      orderId: order._id,
      buyerId: order.buyerId,
      transactionId,
      amount: Number(order.totalAmount.toFixed(2)),
      currency: "BDT",
    });

    const pendingUpdate = await Order.updateOne(
      {
        _id: order._id,
        buyerId: req.user.id,
        paymentStatus: { $in: ["unpaid", "pending", "failed"] },
        status: { $ne: "cancelled" },
      },
      {
        $set: { paymentStatus: "pending" },
      }
    );

    if (
      pendingUpdate.modifiedCount !== 1 &&
      order.paymentStatus !== "pending"
    ) {
      paymentRecord.status = "failed";
      paymentRecord.gatewayResponse = {
        status: "ORDER_STATE_CHANGED",
      };
      await paymentRecord.save();

      return res.status(409).json({
        success: false,
        message:
          "The order payment status changed. Refresh your orders and try again.",
      });
    }

    const form = new URLSearchParams({
      store_id: config.storeId,
      store_passwd: config.storePassword,
      total_amount: paymentRecord.amount.toFixed(2),
      currency: "BDT",
      tran_id: transactionId,
      success_url: `${config.serverUrl}/api/payments/success`,
      fail_url: `${config.serverUrl}/api/payments/fail`,
      cancel_url: `${config.serverUrl}/api/payments/cancel`,
      ipn_url: `${config.serverUrl}/api/payments/ipn`,
      cus_name: order.buyerName,
      cus_email: order.buyerEmail,
      cus_add1: order.deliveryAddress.slice(0, 50),
      cus_city: order.district,
      cus_postcode: "0000",
      cus_country: "Bangladesh",
      cus_phone: order.buyerPhone,
      shipping_method: "NO",
      product_name: order.batchTitle.slice(0, 50),
      product_category: "Agricultural produce",
      product_profile: "general",
      value_a: String(order._id),
    });

    const response = await fetch(
      `${config.apiUrl}/gwprocess/v4/api.php`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
      }
    );

    const gateway = await response.json();

    if (
      !response.ok ||
      gateway.status !== "SUCCESS" ||
      !gateway.GatewayPageURL
    ) {
      await Payment.updateOne(
        {
          _id: paymentRecord._id,
          status: "initiated",
        },
        {
          $set: {
            status: "failed",
            gatewayResponse: gateway,
          },
        }
      );

      await Order.updateOne(
        {
          _id: order._id,
          paymentStatus: "pending",
        },
        {
          $set: { paymentStatus: "failed" },
        }
      );

      return res.status(502).json({
        success: false,
        message:
          "SSLCommerz could not create a payment session. Please try again.",
      });
    }

    await Payment.updateOne(
      {
        _id: paymentRecord._id,
        status: "initiated",
      },
      {
        $set: {
          gatewayResponse: {
            sessionkey: gateway.sessionkey || "",
          },
        },
      }
    );

    return res.json({
      success: true,
      data: {
        paymentUrl: gateway.GatewayPageURL,
        transactionId,
      },
    });
  } catch (error) {
    console.error("Payment initiation failed:", error.message);

    if (paymentRecord) {
      await Payment.updateOne(
        {
          _id: paymentRecord._id,
          status: "initiated",
        },
        {
          $set: {
            status: "failed",
            gatewayResponse: {
              status: "SESSION_INITIALIZATION_ERROR",
            },
          },
        }
      ).catch(() => {});

      await Order.updateOne(
        {
          _id: paymentRecord.orderId,
          paymentStatus: "pending",
        },
        {
          $set: { paymentStatus: "failed" },
        }
      ).catch(() => {});
    }

    return res.status(500).json({
      success: false,
      message: "Unable to start payment. Please try again.",
    });
  }
});

router.post("/demo", verifyToken, verifyUser, async (req, res) => {
  if (process.env.ENABLE_DEMO_PAYMENTS !== "true") {
    return res.status(403).json({
      success: false,
      message:
        "Demo payments are disabled. Enable them in the server environment for a classroom demonstration.",
    });
  }

  const session = await mongoose.startSession();

  try {
    const { orderId } = req.body;

    if (!mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({
        success: false,
        message: "A valid order ID is required.",
      });
    }

    let outcome = null;

    await session.withTransaction(async () => {
      outcome = null;

      const order = await Order.findOne({
        _id: orderId,
        buyerId: req.user.id,
      }).session(session);

      if (!order) {
        outcome = { type: "not_found" };
        return;
      }

      if (order.status === "cancelled") {
        outcome = { type: "cancelled" };
        return;
      }

      const transactionId = `DEMO-${order._id}`;

      const existingPayment = await Payment.findOne({
        transactionId,
      }).session(session);

      if (
        existingPayment?.status === "paid" &&
        order.paymentStatus === "paid"
      ) {
        outcome = { type: "already_paid" };
        return;
      }

      if (order.paymentStatus === "paid") {
        outcome = { type: "other_payment" };
        return;
      }

      if (order.inventoryReserved === false) {
        const batch = await Batch.findOneAndUpdate(
          {
            _id: order.batchId,
            status: "available",
            availableQuantity: { $gte: order.quantity },
            harvestDate: { $gte: new Date() },
          },
          { $inc: { availableQuantity: -order.quantity } },
          { new: true, session }
        );

        if (!batch) {
          await Order.updateOne(
            {
              _id: order._id,
              buyerId: req.user.id,
              status: "open",
              paymentStatus: { $in: ["unpaid", "pending", "failed"] },
            },
            {
              $set: {
                status: "cancelled",
                paymentStatus: "failed",
                inventoryReserved: false,
              },
            },
            { session }
          );
          outcome = { type: "sold_out" };
          return;
        }

        if (batch.availableQuantity === 0) {
          await Batch.updateOne(
            { _id: batch._id, availableQuantity: 0 },
            { $set: { status: "sold_out" } },
            { session }
          );
        }
      }

      const orderUpdate = await Order.updateOne(
        {
          _id: order._id,
          buyerId: req.user.id,
          paymentStatus: { $in: ["unpaid", "pending", "failed"] },
          status: { $ne: "cancelled" },
        },
        {
          $set: {
            paymentStatus: "paid",
            inventoryReserved: true,
          },
        },
        { session }
      );

      if (orderUpdate.modifiedCount !== 1) {
        throw new Error("Order payment state changed during demo payment.");
      }

      await Payment.findOneAndUpdate(
        { transactionId },
        {
          $set: {
            status: "paid",
            paidAt: new Date(),
            gatewayResponse: {
              mode: "demo",
              notice:
                "Simulated payment for project demonstration; no money was charged.",
            },
          },
          $setOnInsert: {
            orderId: order._id,
            buyerId: order.buyerId,
            amount: Number(order.totalAmount.toFixed(2)),
            currency: "BDT",
          },
        },
        {
          upsert: true,
          new: true,
          runValidators: true,
          session,
        }
      );

      outcome = {
        type: "paid",
        orderId: order._id,
      };
    });

    if (outcome?.type === "not_found") {
      return res.status(404).json({
        success: false,
        message: "Order not found.",
      });
    }

    if (outcome?.type === "cancelled") {
      return res.status(409).json({
        success: false,
        message: "Cancelled orders cannot be paid.",
      });
    }

    if (outcome?.type === "other_payment") {
      return res.status(409).json({
        success: false,
        message:
          "This order has already been paid through another method.",
      });
    }

    if (outcome?.type === "conflict") {
      return res.status(409).json({
        success: false,
        message:
          "The order payment status changed. Refresh your orders and try again.",
      });
    }

    if (outcome?.type === "sold_out") {
      return res.status(409).json({
        success: false,
        message: "This batch no longer has enough stock. The order was cancelled and no demo payment was recorded.",
      });
    }

    return res.json({
      success: true,
      data: {
        orderId: outcome.orderId || orderId,
        paymentStatus: "paid",
        mode: "demo",
        ...(outcome.type === "already_paid"
          ? { alreadyPaid: true }
          : {}),
      },
    });
  } catch (error) {
    console.error("Demo payment failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to complete the demo payment.",
    });
  } finally {
    await session.endSession();
  }
});


router.get("/my", verifyToken, verifyUser, async (req, res) => {
  try {
    const payments = await Payment.find({ buyerId: req.user.id }).sort({ createdAt: -1 }).limit(200).lean();
    const orderIds = payments.map((payment) => payment.orderId).filter(Boolean);
    const orders = await Order.find({ _id: { $in: orderIds }, buyerId: req.user.id })
      .select("orderNumber batchTitle cropName operatorName quantity unit")
      .lean();
    const orderMap = new Map(orders.map((order) => [String(order._id), order]));
    const data = payments.map((payment) => ({
      ...payment,
      order: orderMap.get(String(payment.orderId)) || null,
    }));
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Buyer payment history error:", error);
    return res.status(500).json({ success: false, message: "Unable to load payment history." });
  }
});

const handleGatewayFailure = async (transactionId, status) => {
  if (!transactionId) return;

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const payment = await Payment.findOne({
        transactionId,
      }).session(session);

      if (
        !payment ||
        ["paid", "review", "refund_pending", "refunded"].includes(
          payment.status
        )
      ) {
        return;
      }

      const nextStatus = status === "FAILED" ? "failed" : "cancelled";

      const updatedPayment = await Payment.updateOne(
        {
          _id: payment._id,
          status: {
            $nin: ["paid", "review", "refund_pending", "refunded"],
          },
        },
        {
          $set: {
            status: nextStatus,
            gatewayResponse: { status },
          },
        },
        { session }
      );

      if (updatedPayment.modifiedCount !== 1) {
        return;
      }

      await Order.updateOne(
        {
          _id: payment.orderId,
          status: { $ne: "cancelled" },
          paymentStatus: {
            $in: ["unpaid", "pending", "failed"],
          },
        },
        {
          $set: {
            paymentStatus: status === "FAILED" ? "failed" : "unpaid",
          },
        },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }
};

router.post("/success", async (req, res) => {
  const config = getGatewayConfig();

  if (!config) {
    return res.status(503).send("Payment service is not configured.");
  }

  try {
    const result = await processVerifiedPayment(req.body, config);

    return res.redirect(
      redirectToOrders(
        config,
        result.ok
          ? "success"
          : result.reason?.includes("refund")
            ? "refund_pending"
            : "review",
        req.body.tran_id
      )
    );
  } catch (error) {
    console.error("Payment success callback failed:", error.message);

    return res.redirect(
      redirectToOrders(config, "pending", req.body.tran_id)
    );
  }
});

router.post("/fail", async (req, res) => {
  const config = getGatewayConfig();

  if (!config) {
    return res.status(503).send("Payment service is not configured.");
  }

  try {
    await handleGatewayFailure(
      String(req.body.tran_id || ""),
      "FAILED"
    );

    return res.redirect(
      redirectToOrders(config, "failed", req.body.tran_id)
    );
  } catch (error) {
    console.error("Payment failure callback failed:", error.message);

    return res.redirect(
      redirectToOrders(config, "pending", req.body.tran_id)
    );
  }
});

router.post("/cancel", async (req, res) => {
  const config = getGatewayConfig();

  if (!config) {
    return res.status(503).send("Payment service is not configured.");
  }

  try {
    await handleGatewayFailure(
      String(req.body.tran_id || ""),
      "CANCELLED"
    );

    return res.redirect(
      redirectToOrders(config, "cancelled", req.body.tran_id)
    );
  } catch (error) {
    console.error("Payment cancellation callback failed:", error.message);

    return res.redirect(
      redirectToOrders(config, "pending", req.body.tran_id)
    );
  }
});

router.post("/ipn", async (req, res) => {
  const config = getGatewayConfig();

  if (!config) {
    return res.status(503).json({ success: false });
  }

  try {
    const result = await processVerifiedPayment(req.body, config);

    return res.status(result.ok ? 200 : 202).json({
      success: result.ok,
    });
  } catch (error) {
    console.error("Payment IPN processing failed:", error.message);

    return res.status(503).json({ success: false });
  }
});

export default router;
