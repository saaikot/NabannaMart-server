
import "dotenv/config";
import mongoose from "mongoose";

const migrateUserRoles = async () => {
  try {
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing");
    }

    await mongoose.connect(process.env.MONGODB_URI);

    const users = mongoose.connection.db.collection("user");

    const beforeCount = await users.countDocuments({
      role: "buyer",
    });

    console.log("Buyer accounts found:", beforeCount);

    const result = await users.updateMany(
      { role: "buyer" },
      {
        $set: {
          role: "user",
          isVerified: false,
        },
        $unset: {
          operatorVerificationStatus: "",
        },
      }
    );

    console.log("Matched accounts:", result.matchedCount);
    console.log("Updated accounts:", result.modifiedCount);

    const remainingBuyers = await users.countDocuments({
      role: "buyer",
    });

    const updatedUsers = await users.countDocuments({
      role: "user",
      isVerified: false,
    });

    console.log("Remaining buyer accounts:", remainingBuyers);
    console.log("User accounts with isVerified false:", updatedUsers);
  } catch (error) {
    console.error("Migration failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

migrateUserRoles();
