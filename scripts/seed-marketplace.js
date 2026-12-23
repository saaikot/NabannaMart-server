import "dotenv/config";
import mongoose from "mongoose";
import Crop from "../src/models/Crop.js";
import Batch from "../src/models/Batch.js";

const listings = [
  { crop: "Aromatic Rice", title: "Fresh aromatic rice harvest", description: "Newly harvested aromatic rice, cleaned and prepared for local delivery.", price: 78, quantity: 120, availableQuantity: 120, unit: "kg", days: 12, isOrganic: false, status: "available" },
  { crop: "Red Lentils", title: "Locally grown red lentils", description: "Sorted red lentils from a small farmer group.", price: 115, quantity: 80, availableQuantity: 80, unit: "kg", days: 18, isOrganic: false, status: "available" },
  { crop: "Potato", title: "Premium fresh potatoes", description: "Firm seasonal potatoes suitable for everyday meals.", price: 35, quantity: 200, availableQuantity: 165, unit: "kg", days: 8, isOrganic: false, status: "available" },
  { crop: "Tomato", title: "Garden fresh tomatoes", description: "Carefully picked tomatoes from local growers.", price: 55, quantity: 90, availableQuantity: 90, unit: "kg", days: 5, isOrganic: true, status: "available" },
  { crop: "Mango", title: "Seasonal orchard mangoes", description: "Selected seasonal mangoes from a family orchard.", price: 95, quantity: 70, availableQuantity: 70, unit: "kg", days: 24, isOrganic: false, status: "available" },
  { crop: "Banana", title: "Fresh local bananas", description: "Freshly cut banana bunches from local farms.", price: 65, quantity: 45, availableQuantity: 45, unit: "dozen", days: 6, isOrganic: false, status: "available" },
  { crop: "Turmeric", title: "Fresh turmeric roots", description: "Fresh turmeric roots, ready for household processing.", price: 88, quantity: 60, availableQuantity: 60, unit: "kg", days: 30, isOrganic: true, status: "available" },
  { crop: "Leafy Greens", title: "Seasonal leafy greens", description: "Fresh leafy greens harvested in small daily batches.", price: 25, quantity: 100, availableQuantity: 100, unit: "bundle", days: 3, isOrganic: true, status: "available" },
  { crop: "Potato", title: "Bulk potato harvest lot", description: "A bulk lot of locally grown potatoes.", price: 32, quantity: 150, availableQuantity: 0, unit: "kg", days: 10, isOrganic: false, status: "sold_out" },
  { crop: "Tomato", title: "Tomato harvest lot sold out", description: "A completed seasonal tomato listing.", price: 48, quantity: 75, availableQuantity: 0, unit: "kg", days: 7, isOrganic: false, status: "sold_out" },
  { crop: "Red Lentils", title: "Previous lentil harvest", description: "A sample expired listing retained for status demonstrations.", price: 108, quantity: 55, availableQuantity: 18, unit: "kg", days: -4, isOrganic: false, status: "expired" },
  { crop: "Aromatic Rice", title: "Archived aromatic rice lot", description: "A sample past-harvest listing retained for status demonstrations.", price: 74, quantity: 95, availableQuantity: 30, unit: "kg", days: -2, isOrganic: true, status: "expired" },
];

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is missing");
  await mongoose.connect(process.env.MONGODB_URI, { dbName: "nabannamart" });

  const operators = await mongoose.connection.db.collection("user")
    .find({ role: "operator", isVerified: true })
    .sort({ createdAt: 1 })
    .limit(2)
    .toArray();

  if (operators.length < 2) {
    throw new Error("At least two verified Farmer Group accounts are required. Register and verify a second operator, then run this seed again.");
  }

  const crops = await Crop.find({ isActive: true }).lean();
  const cropByName = new Map(crops.map((crop) => [crop.name, crop]));
  if (cropByName.size < 8) throw new Error("Run npm run seed:crops before seeding marketplace batches.");

  for (let index = 0; index < listings.length; index += 1) {
    const listing = listings[index];
    const crop = cropByName.get(listing.crop);
    const operator = operators[index % operators.length];
    if (!crop) throw new Error(`Missing crop catalog item: ${listing.crop}`);

    const harvestDate = new Date();
    harvestDate.setDate(harvestDate.getDate() + listing.days);
    await Batch.updateOne(
      { title: listing.title, operatorId: operator._id },
      {
        $set: {
          crop: crop._id,
          cropName: crop.name,
          cropCategory: crop.category,
          title: listing.title,
          description: listing.description,
          operatorId: operator._id,
          operatorName: operator.farmName || operator.name || "Verified Farmer Group",
          district: operator.district || "Dhaka",
          price: listing.price,
          quantity: listing.quantity,
          availableQuantity: listing.availableQuantity,
          unit: listing.unit,
          harvestDate,
          isOrganic: listing.isOrganic,
          status: listing.status,
        },
      },
      { upsert: true }
    );
  }

  console.log(`Marketplace seed completed: ${listings.length} batches across two verified operators.`);
};

run()
  .catch((error) => {
    console.error("Marketplace seed failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  });
