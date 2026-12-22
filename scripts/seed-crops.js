import "dotenv/config";
import mongoose from "mongoose";
import Crop from "../src/models/Crop.js";

const crops = [
  { name: "Aromatic Rice", slug: "aromatic-rice", category: "grains", description: "Fragrant rice varieties sourced from local growing regions.", unit: "kg" },
  { name: "Red Lentils", slug: "red-lentils", category: "pulses", description: "Everyday masoor dal, carefully cleaned and graded.", unit: "kg" },
  { name: "Potato", slug: "potato", category: "vegetables", description: "Fresh seasonal potatoes for daily cooking.", unit: "kg" },
  { name: "Tomato", slug: "tomato", category: "vegetables", description: "Fresh tomatoes selected at harvest.", unit: "kg" },
  { name: "Mango", slug: "mango", category: "fruits", description: "Seasonal Bangladeshi mangoes from local orchards.", unit: "kg" },
  { name: "Banana", slug: "banana", category: "fruits", description: "Fresh locally grown bananas.", unit: "dozen" },
  { name: "Turmeric", slug: "turmeric", category: "spices", description: "Locally grown turmeric for fresh spice processing.", unit: "kg" },
  { name: "Leafy Greens", slug: "leafy-greens", category: "organic", description: "Seasonal leafy produce from small-scale growers.", unit: "bundle" },
];

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is missing");
  await mongoose.connect(process.env.MONGODB_URI, { dbName: "nabannamart" });
  for (const crop of crops) {
    await Crop.updateOne({ slug: crop.slug }, { $setOnInsert: crop }, { upsert: true });
  }
  console.log("Crop seed completed. 8 catalog crops are available.");
};

run()
  .catch((error) => {
    console.error("Crop seed failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  });
