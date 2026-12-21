
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";

const baseURL = process.env.BETTER_AUTH_URL;

if (!baseURL) {
  throw new Error("BETTER_AUTH_URL is missing");
}

const JWKS = createRemoteJWKSet(
  new URL("/api/auth/jwks", baseURL)
);

const allowedRoles = ["user", "operator", "admin"];

export const verifyToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authentication token is required",
      });
    }

    const token = authHeader.slice(7).trim();

    if (!token || token.includes(" ")) {
      return res.status(401).json({
        success: false,
        message: "Invalid authorization header",
      });
    }

    const { payload } = await jwtVerify(token, JWKS, {
      issuer: baseURL,
      audience: baseURL,
      algorithms: ["EdDSA"],
    });

    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      !allowedRoles.includes(payload.role) ||
      typeof payload.isVerified !== "boolean"
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid token payload",
      });
    }

    req.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
      isVerified: payload.isVerified,
    };

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token",
    });
  }
};

const getCurrentUser = async (req, res) => {
  try {
    if (!ObjectId.isValid(req.user?.id)) {
      res.status(401).json({
        success: false,
        message: "Invalid user identity",
      });
      return null;
    }

    const database = mongoose.connection.db;

    if (!database) {
      res.status(503).json({
        success: false,
        message: "Database is unavailable",
      });
      return null;
    }

    const user = await database.collection("user").findOne(
      {
        _id: new ObjectId(req.user.id),
      },
      {
        projection: {
          role: 1,
          isVerified: 1,
        },
      }
    );

    if (!user) {
      res.status(401).json({
        success: false,
        message: "User account was not found",
      });
      return null;
    }

    if (!allowedRoles.includes(user.role)) {
      res.status(403).json({
        success: false,
        message: "Invalid account role",
      });
      return null;
    }

    req.user.role = user.role;
    req.user.isVerified = user.isVerified === true;

    return user;
  } catch (error) {
    res.status(503).json({
      success: false,
      message: "Unable to verify current user permissions",
    });
    return null;
  }
};

export const verifyUser = async (req, res, next) => {
  const user = await getCurrentUser(req, res);

  if (!user) return;

  if (user.role !== "user") {
    return res.status(403).json({
      success: false,
      message: "User access required",
    });
  }

  next();
};

export const verifyOperator = async (req, res, next) => {
  const user = await getCurrentUser(req, res);

  if (!user) return;

  if (user.role !== "operator") {
    return res.status(403).json({
      success: false,
      message: "Operator access required",
    });
  }

  if (user.isVerified !== true) {
    return res.status(403).json({
      success: false,
      message: "Operator verification is required",
    });
  }

  next();
};

export const verifyAdmin = async (req, res, next) => {
  const user = await getCurrentUser(req, res);

  if (!user) return;

  if (user.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Admin access required",
    });
  }

  next();
};
