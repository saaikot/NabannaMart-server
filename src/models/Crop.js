import mongoose from "mongoose";

const cropSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    category: {
      type: String,
      required: true,
      enum: ["grains", "vegetables", "fruits", "pulses", "spices", "organic"],
      index: true,
    },
    description: { type: String, required: true, maxlength: 500 },
    unit: { type: String, default: "kg", trim: true },
    imageUrl: { type: String, default: "" },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

cropSchema.index({ name: "text", description: "text" });

const Crop = mongoose.models.Crop || mongoose.model("Crop", cropSchema);
export default Crop;
