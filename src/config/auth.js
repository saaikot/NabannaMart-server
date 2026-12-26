
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { createAuthMiddleware, APIError } from "better-auth/api";
import mongoose from "mongoose";

const districts = [
  "Bagerhat",
  "Bandarban",
  "Barguna",
  "Barishal",
  "Bhola",
  "Bogura",
  "Brahmanbaria",
  "Chandpur",
  "Chapainawabganj",
  "Chattogram",
  "Chuadanga",
  "Cox's Bazar",
  "Cumilla",
  "Dhaka",
  "Dinajpur",
  "Faridpur",
  "Feni",
  "Gaibandha",
  "Gazipur",
  "Gopalganj",
  "Habiganj",
  "Jamalpur",
  "Jashore",
  "Jhalokathi",
  "Jhenaidah",
  "Joypurhat",
  "Khagrachhari",
  "Khulna",
  "Kishoreganj",
  "Kurigram",
  "Kushtia",
  "Lakshmipur",
  "Lalmonirhat",
  "Madaripur",
  "Magura",
  "Manikganj",
  "Meherpur",
  "Moulvibazar",
  "Munshiganj",
  "Mymensingh",
  "Naogaon",
  "Narail",
  "Narayanganj",
  "Narsingdi",
  "Natore",
  "Netrokona",
  "Nilphamari",
  "Noakhali",
  "Pabna",
  "Panchagarh",
  "Patuakhali",
  "Pirojpur",
  "Rajbari",
  "Rajshahi",
  "Rangamati",
  "Rangpur",
  "Satkhira",
  "Shariatpur",
  "Sherpur",
  "Sirajganj",
  "Sunamganj",
  "Sylhet",
  "Tangail",
  "Thakurgaon",
];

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
    advanced: {
      defaultCookieAttributes: {
        sameSite: "none",
        secure: true,
        httpOnly: true,
      },
    },

    database: mongodbAdapter(database, {
      client: mongoClient,
    }),

    secret: process.env.BETTER_AUTH_SECRET,
    baseURL,

    trustedOrigins: [
      process.env.CLIENT_URL,
      "http://localhost:3000",
      "http://localhost:3001",
      "http://localhost:3002",
    ],

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      maxPasswordLength: 128,
    },

    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? {
          socialProviders: {
            google: {
              clientId: process.env.GOOGLE_CLIENT_ID,
              clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            },
          },
        }
      : {}),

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

    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const body = ctx.body || {};

        if (ctx.path === "/sign-up/email") {
          const {
            name,
            email,
            password,
            role,
            phone,
            district,
            farmName,
          } = body;

          const safeRole =
            role === "operator" ? "operator" : "user";

          if (
            typeof name !== "string" ||
            !name.trim() ||
            typeof email !== "string" ||
            !email.trim() ||
            typeof phone !== "string" ||
            !phone.trim() ||
            typeof district !== "string" ||
            !districts.includes(district.trim())
          ) {
            throw new APIError("BAD_REQUEST", {
              message:
                "Name, email, phone and a valid district are required.",
            });
          }

          if (
            typeof password !== "string" ||
            password.length < 6 ||
            password.length > 128 ||
            !/[A-Z]/.test(password) ||
            !/[a-z]/.test(password)
          ) {
            throw new APIError("BAD_REQUEST", {
              message:
                "Password must contain at least 6 characters, one uppercase letter and one lowercase letter.",
            });
          }

          if (
            safeRole === "operator" &&
            (typeof farmName !== "string" || !farmName.trim())
          ) {
            throw new APIError("BAD_REQUEST", {
              message:
                "Farm or Group Name is required for operators.",
            });
          }

          return {
            context: {
              ...ctx,
              body: {
                ...body,
                name: name.trim(),
                email: email.trim().toLowerCase(),
                phone: phone.trim(),
                district: district.trim(),
                role: safeRole,
                farmName:
                  typeof farmName === "string"
                    ? farmName.trim()
                    : undefined,
              },
            },
          };
        }

        if (
          ctx.path === "/update-user" &&
          Object.prototype.hasOwnProperty.call(body, "role")
        ) {
          throw new APIError("FORBIDDEN", {
            message:
              "Account role cannot be changed through this endpoint.",
          });
        }
      }),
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

        update: {
          before: async (user) => {
            if (
              Object.prototype.hasOwnProperty.call(user, "role") ||
              Object.prototype.hasOwnProperty.call(user, "isVerified")
            ) {
              return false;
            }

            return {
              data: user,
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
