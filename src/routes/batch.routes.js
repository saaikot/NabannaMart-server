import express from "express";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import Batch from "../models/Batch.js";
import Crop from "../models/Crop.js";
import { verifyToken, verifyOperatorAccount } from "../middlewares/auth.middleware.js";

const router = express.Router();
const PAGE_SIZE = 9;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

router.get("/", async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const filter = { status: "available", availableQuantity: { $gt: 0 }, harvestDate: { $gte: new Date() } };

    if (req.query.category && req.query.category !== "all") {
      filter.cropCategory = String(req.query.category);
    }

    if (req.query.district) {
      filter.district = new RegExp(escapeRegex(String(req.query.district).trim()), "i");
    }

    if (req.query.search && String(req.query.search).trim()) {
      const term = new RegExp(escapeRegex(String(req.query.search).trim()), "i");
      filter.$or = [
        { title: term },
        { cropName: term },
        { description: term },
        { district: term },
      ];
    }

    if (req.query.organic === "true") filter.isOrganic = true;

    const sortOptions = {
      newest: { createdAt: -1 },
      price_asc: { price: 1, createdAt: -1 },
      price_desc: { price: -1, createdAt: -1 },
      harvest_soonest: { harvestDate: 1, createdAt: -1 },
    };
    const sort = sortOptions[String(req.query.sort)] || sortOptions.newest;

    const [items, total] = await Promise.all([
      Batch.find(filter)
        .sort(sort)
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .select("-__v")
        .lean(),
      Batch.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      pagination: {
        page,
        limit: PAGE_SIZE,
        total,
        totalPages: Math.ceil(total / PAGE_SIZE),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load batches." });
  }
});

router.get("/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid batch ID." });
    }

    const batch = await Batch.findById(req.params.id).select("-__v").lean();
    if (!batch) {
      return res.status(404).json({ success: false, message: "Batch not found." });
    }

    res.json({ success: true, data: batch });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load batch." });
  }
});

router.post("/", verifyToken, verifyOperatorAccount, async (req, res) => {
  try {
    if (req.user.isVerified !== true) {
      return res.status(403).json({
        success: false,
        message: "Your operator account must be verified before creating batches.",
      });
    }

    const {
      cropId,
      title,
      description,
      price,
      quantity,
      harvestDate,
      isOrganic = false,
    } = req.body;

    if (
      !ObjectId.isValid(String(cropId || "")) ||
      typeof title !== "string" ||
      !title.trim() ||
      typeof description !== "string" ||
      !description.trim() ||
      !Number.isFinite(Number(price)) ||
      Number(price) <= 0 ||
      !Number.isFinite(Number(quantity)) ||
      Number(quantity) <= 0 ||
      !harvestDate ||
      !Number.isFinite(new Date(harvestDate).getTime()) ||
      typeof isOrganic !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide valid crop, title, description, price, quantity and harvest date.",
      });
    }

    const crop = await Crop.findOne({ _id: cropId, isActive: true }).lean();
    if (!crop) {
      return res.status(400).json({ success: false, message: "Selected crop is unavailable." });
    }

    const database = mongoose.connection.db;
    const operator = await database.collection("user").findOne(
      { _id: new ObjectId(req.user.id) },
      { projection: { name: 1, fullName: 1, district: 1 } }
    );

    if (!operator) {
      return res.status(401).json({ success: false, message: "Operator account was not found." });
    }

    const district = typeof operator.district === "string" ? operator.district.trim() : "";
    if (!district) {
      return res.status(400).json({
        success: false,
        message: "Add your district to your profile before creating a batch.",
      });
    }

    const batch = await Batch.create({
      crop: crop._id,
      cropName: crop.name,
      cropCategory: crop.category,
      title: title.trim(),
      description: description.trim(),
      operatorId: new mongoose.Types.ObjectId(req.user.id),
      operatorName: operator.name || operator.fullName || "Verified farmer",
      district,
      price: Number(price),
      quantity: Number(quantity),
      availableQuantity: Number(quantity),
      unit: crop.unit || "kg",
      harvestDate: new Date(harvestDate),
      isOrganic,
    });

    res.status(201).json({
      success: true,
      message: "Batch created successfully.",
      data: batch,
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to create batch." });
  }
});

export default router;
