import mongoose from "mongoose";

const batchSchema = new mongoose.Schema(
  {
    crop: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Crop",
      required: true,
      index: true,
    },
    cropName: { type: String, required: true, trim: true, maxlength: 100 },
    cropCategory: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, required: true, trim: true, maxlength: 1000 },
    operatorId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    operatorName: { type: String, required: true, trim: true },
    district: { type: String, required: true, trim: true, index: true },
    price: { type: Number, required: true, min: 0 },
    minOrderKg: { type: Number, required: true, min: 1, default: 1 },
    deliveryCharge: { type: Number, required: true, min: 0, default: 0 },
    quantity: { type: Number, required: true, min: 0 },
    availableQuantity: { type: Number, required: true, min: 0 },
    unit: { type: String, default: "kg", trim: true },
    harvestDate: { type: Date, required: true, index: true },
    isOrganic: { type: Boolean, default: false, index: true },
    status: {
      type: String,
      enum: ["available", "sold_out", "expired", "dispatched", "delivered", "cancelled"],
      default: "available",
      index: true,
    },
  },
  { timestamps: true }
);

batchSchema.index({ title: "text", cropName: "text", description: "text" });

const Batch = mongoose.models.Batch || mongoose.model("Batch", batchSchema);
export default Batch;
