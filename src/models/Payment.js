import mongoose from "mongoose";

const paymentSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    buyerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    transactionId: { type: String, required: true, unique: true, index: true },
    gatewayTransactionId: { type: String, default: "" },
    validationId: { type: String, default: "" },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "BDT" },
    status: { type: String, enum: ["initiated", "paid", "failed", "cancelled", "review", "refund_pending", "refunded"], default: "initiated", index: true },
    gatewayResponse: { type: mongoose.Schema.Types.Mixed, default: null },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const Payment = mongoose.models.Payment || mongoose.model("Payment", paymentSchema);
export default Payment;
