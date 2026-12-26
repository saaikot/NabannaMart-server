import express from "express";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import { verifyToken, verifyUser } from "../middlewares/auth.middleware.js";

const router = express.Router();

const getGatewayConfig = () => {
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;
  const apiUrl = process.env.SERVER_PUBLIC_URL;
  const clientUrl = process.env.CLIENT_URL;
  if (!storeId || !storePassword || !apiUrl || !clientUrl) return null;
  const live = process.env.SSLCOMMERZ_IS_LIVE === "true";
  return {
    storeId,
    storePassword,
    apiUrl: live ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com",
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
  const response = await fetch(`${config.apiUrl}/validator/api/validationserverAPI.php?${params}`);
  if (!response.ok) throw new Error("Payment validation service is unavailable.");
  return response.json();
};

const processVerifiedPayment = async (payload, config) => {
  const transactionId = String(payload.tran_id || "");
  const valId = String(payload.val_id || "");
  if (!transactionId || !valId) return { ok: false, reason: "Missing transaction validation details." };

  const payment = await Payment.findOne({ transactionId });
  if (!payment) return { ok: false, reason: "Payment record not found." };
  if (payment.status === "paid") return { ok: true, payment };

  const validation = await validateGatewayTransaction(valId, config);
  const valid =
    ["VALID", "VALIDATED"].includes(validation.status) &&
    validation.tran_id === payment.transactionId &&
    validation.val_id === valId &&
    validation.value_a === String(payment.orderId) &&
    validation.currency === payment.currency &&
    Number(validation.amount).toFixed(2) === Number(payment.amount).toFixed(2);

  if (!valid) {
    payment.status = "review";
    payment.validationId = valId;
    payment.gatewayResponse = validation;
    await payment.save();
    return { ok: false, reason: "Gateway validation did not match this order." };
  }

  if (String(validation.risk_level) === "1") {
    payment.status = "review";
    payment.validationId = valId;
    payment.gatewayResponse = validation;
    await payment.save();
    return { ok: false, reason: "Payment requires manual risk review." };
  }

  const orderUpdate = await Order.updateOne(
    { _id: payment.orderId, status: { $ne: "cancelled" }, paymentStatus: { $in: ["unpaid", "pending", "failed"] } },
    { $set: { paymentStatus: "paid" } }
  );
  if (orderUpdate.modifiedCount !== 1) {
    const cancelledOrder = await Order.findOneAndUpdate(
      { _id: payment.orderId, status: "cancelled", paymentStatus: { $in: ["unpaid", "pending", "failed", "refund_pending"] } },
      { $set: { paymentStatus: "refund_pending" } },
      { new: true }
    );
    payment.status = cancelledOrder ? "refund_pending" : "review";
    payment.validationId = valId;
    payment.gatewayResponse = cancelledOrder
      ? { ...validation, notice: "Gateway payment arrived after order cancellation. Refund processing is required." }
      : validation;
    payment.gatewayTransactionId = validation.bank_tran_id || "";
    payment.paidAt = new Date();
    await payment.save();
    return { ok: false, reason: cancelledOrder ? "Payment received after cancellation; refund is pending." : "This order already has a completed payment or needs manual payment review." };
  }

  payment.status = "paid";
  payment.validationId = valId;
  payment.gatewayTransactionId = validation.bank_tran_id || "";
  payment.gatewayResponse = validation;
  payment.paidAt = new Date();
  await payment.save();
  return { ok: true, payment, orderUpdate };
};

const redirectToOrders = (config, status, transactionId = "") => {
  const query = new URLSearchParams({ payment: status });
  if (transactionId) query.set("transaction", transactionId);
  return `${config.clientUrl}/dashboard/orders?${query.toString()}`;
};

router.post("/initiate", verifyToken, verifyUser, async (req, res) => {
  let paymentRecord = null;

  try {
    const config = getGatewayConfig();
    if (!config) {
      return res.status(503).json({ success: false, message: "SSLCommerz is not configured. Add the server credentials and public API URL." });
    }
    const { orderId } = req.body;
    if (!mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({ success: false, message: "A valid order ID is required." });
    }
    const order = await Order.findOne({ _id: orderId, buyerId: req.user.id });
    if (!order) return res.status(404).json({ success: false, message: "Order not found." });
    if (order.paymentStatus === "paid") {
      return res.status(409).json({ success: false, message: "This order has already been paid." });
    }
    if (order.status === "cancelled") {
      return res.status(409).json({ success: false, message: "Cancelled orders cannot be paid." });
    }
    if (order.totalAmount < 10 || order.totalAmount > 500000) {
      return res.status(400).json({ success: false, message: "SSLCommerz supports transaction amounts from BDT 10 to BDT 500,000." });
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
      { _id: order._id, buyerId: req.user.id, paymentStatus: { $in: ["unpaid", "pending", "failed"] }, status: { $ne: "cancelled" } },
      { $set: { paymentStatus: "pending" } }
    );
    if (pendingUpdate.modifiedCount !== 1 && order.paymentStatus !== "pending") {
      paymentRecord.status = "failed";
      paymentRecord.gatewayResponse = { status: "ORDER_STATE_CHANGED" };
      await paymentRecord.save();
      return res.status(409).json({ success: false, message: "The order payment status changed. Refresh your orders and try again." });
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

    const response = await fetch(`${config.apiUrl}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const gateway = await response.json();
    if (!response.ok || gateway.status !== "SUCCESS" || !gateway.GatewayPageURL) {
      paymentRecord.status = "failed";
      paymentRecord.gatewayResponse = gateway;
      await paymentRecord.save();
      await Order.updateOne(
        { _id: order._id, paymentStatus: "pending" },
        { $set: { paymentStatus: "failed" } }
      );
      return res.status(502).json({ success: false, message: "SSLCommerz could not create a payment session. Please try again." });
    }

    paymentRecord.gatewayResponse = { sessionkey: gateway.sessionkey || "" };
    await paymentRecord.save();
    return res.json({ success: true, data: { paymentUrl: gateway.GatewayPageURL, transactionId } });
  } catch {
    if (paymentRecord && paymentRecord.status !== "paid") {
      paymentRecord.status = "failed";
      paymentRecord.gatewayResponse = { status: "SESSION_INITIALIZATION_ERROR" };
      await paymentRecord.save().catch(() => {});
      await Order.updateOne(
        { _id: paymentRecord.orderId, paymentStatus: "pending" },
        { $set: { paymentStatus: "failed" } }
      ).catch(() => {});
    }
    return res.status(500).json({ success: false, message: "Unable to start payment. Please try again." });
  }
});

router.post("/demo", verifyToken, verifyUser, async (req, res) => {
  if (process.env.ENABLE_DEMO_PAYMENTS !== "true") {
    return res.status(403).json({ success: false, message: "Demo payments are disabled. Enable them in the server environment for a classroom demonstration." });
  }

  try {
    const { orderId } = req.body;
    if (!mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({ success: false, message: "A valid order ID is required." });
    }

    const order = await Order.findOne({ _id: orderId, buyerId: req.user.id });
    if (!order) return res.status(404).json({ success: false, message: "Order not found." });
    if (order.status === "cancelled") {
      return res.status(409).json({ success: false, message: "Cancelled orders cannot be paid." });
    }

    const transactionId = `DEMO-${order._id}`;
    const existingPayment = await Payment.findOne({ transactionId });
    if (existingPayment?.status === "paid" && order.paymentStatus === "paid") {
      return res.json({ success: true, data: { orderId: order._id, paymentStatus: "paid", mode: "demo", alreadyPaid: true } });
    }
    if (order.paymentStatus === "paid") {
      return res.status(409).json({ success: false, message: "This order has already been paid through another method." });
    }

    const orderUpdate = await Order.updateOne(
      { _id: order._id, buyerId: req.user.id, paymentStatus: { $in: ["unpaid", "pending", "failed"] }, status: { $ne: "cancelled" } },
      { $set: { paymentStatus: "paid" } }
    );
    if (orderUpdate.modifiedCount !== 1) {
      return res.status(409).json({ success: false, message: "The order payment status changed. Refresh your orders and try again." });
    }

    await Payment.findOneAndUpdate(
      { transactionId },
      {
        $set: { status: "paid", paidAt: new Date(), gatewayResponse: { mode: "demo", notice: "Simulated payment for project demonstration; no money was charged." } },
        $setOnInsert: { orderId: order._id, buyerId: order.buyerId, amount: Number(order.totalAmount.toFixed(2)), currency: "BDT" },
      },
      { upsert: true, new: true, runValidators: true }
    );

    return res.json({ success: true, data: { orderId: order._id, paymentStatus: "paid", mode: "demo" } });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to complete the demo payment." });
  }
});

router.post("/success", async (req, res) => {
  const config = getGatewayConfig();
  if (!config) return res.status(503).send("Payment service is not configured.");
  try {
    const result = await processVerifiedPayment(req.body, config);
    return res.redirect(redirectToOrders(config, result.ok ? "success" : "review", req.body.tran_id));
  } catch {
    return res.redirect(redirectToOrders(config, "pending", req.body.tran_id));
  }
});

router.post("/fail", async (req, res) => {
  const config = getGatewayConfig();
  if (!config) return res.status(503).send("Payment service is not configured.");
  const payment = await Payment.findOne({ transactionId: String(req.body.tran_id || "") });
  if (payment && payment.status !== "paid") {
    payment.status = "failed";
    payment.gatewayResponse = { status: "FAILED" };
    await payment.save();
    await Order.updateOne(
      { _id: payment.orderId, paymentStatus: { $in: ["unpaid", "pending", "failed"] } },
      { $set: { paymentStatus: "failed" } }
    );
  }
  return res.redirect(redirectToOrders(config, "failed", req.body.tran_id));
});

router.post("/cancel", async (req, res) => {
  const config = getGatewayConfig();
  if (!config) return res.status(503).send("Payment service is not configured.");
  const payment = await Payment.findOne({ transactionId: String(req.body.tran_id || "") });
  if (payment && payment.status !== "paid") {
    payment.status = "cancelled";
    payment.gatewayResponse = { status: "CANCELLED" };
    await payment.save();
    await Order.updateOne(
      { _id: payment.orderId, paymentStatus: { $in: ["unpaid", "pending", "failed"] } },
      { $set: { paymentStatus: "unpaid" } }
    );
  }
  return res.redirect(redirectToOrders(config, "cancelled", req.body.tran_id));
});

router.post("/ipn", async (req, res) => {
  const config = getGatewayConfig();
  if (!config) return res.status(503).json({ success: false });
  try {
    const result = await processVerifiedPayment(req.body, config);
    return res.status(result.ok ? 200 : 202).json({ success: result.ok });
  } catch {
    return res.status(503).json({ success: false });
  }
});

export default router;
