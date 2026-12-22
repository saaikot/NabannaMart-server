import express from "express";
import Crop from "../models/Crop.js";

const router = express.Router();

router.get("/", async (req, res) => {
  try {
    const { category, search } = req.query;
    const filter = { isActive: true };

    if (category && category !== "all") {
      const allowed = ["grains", "vegetables", "fruits", "pulses", "spices", "organic"];
      if (!allowed.includes(String(category))) {
        return res.status(400).json({ success: false, message: "Invalid crop category." });
      }
      filter.category = String(category);
    }

    if (search && String(search).trim()) {
      filter.$text = { $search: String(search).trim() };
    }

    const crops = await Crop.find(filter)
      .select("name slug category description unit imageUrl")
      .sort({ name: 1 })
      .limit(60)
      .lean();

    res.json({ success: true, count: crops.length, data: crops });
  } catch (error) {
    res.status(500).json({ success: false, message: "Unable to load crops." });
  }
});

export default router;
