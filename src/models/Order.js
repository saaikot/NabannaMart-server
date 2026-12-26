import mongoose from "mongoose";

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, required: true, unique: true, index: true },
    buyerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    buyerName: { type: String, required: true, trim: true },
    buyerEmail: { type: String, required: true, lowercase: true, trim: true },
    buyerPhone: { type: String, required: true, trim: true },
    deliveryAddress: { type: String, required: true, trim: true },
    batchId: { type: mongoose.Schema.Types.ObjectId, ref: "Batch", required: true, index: true },
    batchTitle: { type: String, required: true, trim: true },
    cropName: { type: String, required: true, trim: true },
    operatorId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    operatorName: { type: String, required: true, trim: true },
    district: { type: String, required: true, trim: true },
    quantity: { type: Number, required: true, min: 1 },
    unit: { type: String, required: true, trim: true },
    unitPrice: { type: Number, required: true, min: 0 },
    deliveryCharge: { type: Number, required: true, min: 0, default: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    // Existing orders were reserved at creation; new orders explicitly start unreserved.
    inventoryReserved: { type: Boolean, default: true, index: true },
    status: {
      type: String,
      enum: ["open", "dispatched", "delivered", "pending", "confirmed", "processing", "completed", "cancelled"],
      default: "open",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "pending", "paid", "failed", "refund_pending", "refunded"],
      default: "unpaid",
      index: true,
    },
  },
  { timestamps: true }
);

orderSchema.index({ buyerId: 1, createdAt: -1 });

const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);
export default Order;
