
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import mongoose from "mongoose";

const createAuth = () => {
  const mongoClient = mongoose.connection.getClient();
  const database = mongoose.connection.db;

  if (!database) {
    throw new Error("MongoDB database is not connected");
  }

  if (!process.env.BETTER_AUTH_SECRET) {
    throw new Error("BETTER_AUTH_SECRET is missing");
  }

  if (!process.env.BETTER_AUTH_URL) {
    throw new Error("BETTER_AUTH_URL is missing");
  }

  if (!process.env.CLIENT_URL) {
    throw new Error("CLIENT_URL is missing");
  }

  const baseURL = process.env.BETTER_AUTH_URL;

  return betterAuth({
    database: mongodbAdapter(database, {
      client: mongoClient,
    }),

    secret: process.env.BETTER_AUTH_SECRET,
    baseURL,

    trustedOrigins: [
      process.env.CLIENT_URL,
      "http://localhost:3000",
      "http://localhost:3001",
    ],

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
    },

    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: true,
        },

        isVerified: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },

        phone: {
          type: "string",
          required: false,
        },

        district: {
          type: "string",
          required: false,
        },

        address: {
          type: "string",
          required: false,
        },

        farmName: {
          type: "string",
          required: false,
        },
      },
    },

    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const safeRole =
              user.role === "operator" ? "operator" : "user";

            return {
              data: {
                ...user,
                role: safeRole,
                isVerified: false,
              },
            };
          },
        },
      },
    },

    plugins: [
      jwt({
        jwt: {
          issuer: baseURL,
          audience: baseURL,
          expirationTime: "15m",

          definePayload: ({ user }) => ({
            email: user.email,
            role: user.role,
            isVerified: user.isVerified,
          }),
        },
      }),
    ],
  });
};

export default createAuth;
