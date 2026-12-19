
import "dotenv/config";

import createApp from "./app.js";
import connectDB from "./config/db.js";
import createAuth from "./config/auth.js";

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  try {
    await connectDB();

    const auth = createAuth();
    const app = createApp(auth);

    app.listen(PORT, () => {
      console.log(`NabannaMart server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
};

startServer();
