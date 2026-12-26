import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import Batch from "../models/Batch.js";
import Crop from "../models/Crop.js";

const router = express.Router();

const SYSTEM_INSTRUCTION = `You are NabannaMart's agricultural information assistant for people in Bangladesh.
Help with general crop cultivation, soil preparation, seasonal planning, irrigation, pest prevention, harvest handling, storage, and responsible marketplace use.
Use clear, practical English. When useful, mention that local soil, weather, and district conditions can change recommendations.
Do not claim to diagnose a crop disease with certainty from a text description. For serious crop loss, pesticide use, or uncertain disease identification, recommend checking with a local agricultural extension officer and following official product labels.
Never invent current market prices, weather readings, government rules, or product availability. Explain uncertainty clearly.
Keep answers focused and avoid unrelated topics.`;

router.post("/assistant", verifyToken, async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ success: false, message: "The agricultural assistant is not configured yet." });
    }

    const message = typeof req.body.message === "string" ? req.body.message.trim() : "";
    if (!message || message.length > 1200) {
      return res.status(400).json({ success: false, message: "Enter a question between 1 and 1,200 characters." });
    }

    const history = Array.isArray(req.body.history) ? req.body.history.slice(-8) : [];
    const contents = history
      .filter((item) =>
        item &&
        ["user", "model"].includes(item.role) &&
        typeof item.text === "string" &&
        item.text.trim().length > 0 &&
        item.text.length <= 1200
      )
      .map((item) => ({
        role: item.role,
        parts: [{ text: item.text.trim() }],
      }));

    const [openBatches, cropCatalog] = await Promise.all([
      Batch.find({
        status: "available",
        availableQuantity: { $gt: 0 },
        harvestDate: { $gte: new Date() },
      })
        .sort({ harvestDate: 1 })
        .limit(8)
        .select("title cropName district harvestDate price unit availableQuantity isOrganic")
        .lean(),
      Crop.find({ isActive: true })
        .sort({ name: 1 })
        .limit(30)
        .select("name category description")
        .lean(),
    ]);

    const platformContext = {
      activeCrops: cropCatalog.map(({ name, category, description }) => ({
        name,
        category,
        description,
      })),
      currentlyOpenBatches: openBatches.map((batch) => ({
        title: batch.title,
        crop: batch.cropName,
        district: batch.district,
        harvestDate: batch.harvestDate,
        pricePerUnit: batch.price,
        unit: batch.unit,
        availableQuantity: batch.availableQuantity,
        organic: batch.isOrganic,
      })),
    };

    contents.push({
      role: "user",
      parts: [{
        text: `Platform data (use only when relevant; do not claim this is exhaustive): ${JSON.stringify(platformContext)}\n\nUser question: ${message}`,
      }],
    });

    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
          contents,
          generationConfig: { temperature: 0.4, maxOutputTokens: 700 },
        }),
      }
    );

    const result = await response.json();
    if (!response.ok) {
      return res.status(response.status === 429 ? 429 : 502).json({
        success: false,
        message: response.status === 429
          ? "The assistant is busy. Please try again shortly."
          : "The agricultural assistant could not answer right now. Check the server configuration and try again.",
      });
    }

    const answer = result.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || "")
      .join("")
      .trim();

    if (!answer) {
      return res.status(502).json({ success: false, message: "The assistant returned an empty response. Please try again." });
    }

    return res.json({ success: true, data: { answer } });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to contact the agricultural assistant." });
  }
});

export default router;
