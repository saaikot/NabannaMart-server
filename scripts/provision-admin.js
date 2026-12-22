import "dotenv/config";
import mongoose from "mongoose";

const run = async () => {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) {
    throw new Error("Set ADMIN_EMAIL in your local server .env file first.");
  }
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is missing from the local server .env file.");
  }

  await mongoose.connect(process.env.MONGODB_URI, { dbName: "nabannamart" });
  const result = await mongoose.connection.db.collection("user").updateOne(
    { email },
    { $set: { role: "admin", isVerified: true, updatedAt: new Date() } }
  );

  if (result.matchedCount === 0) {
    throw new Error("No account found for ADMIN_EMAIL. Register that account first.");
  }

  console.log("Admin role assigned successfully.");
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
