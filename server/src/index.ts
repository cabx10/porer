import express from "express";
import cors from "cors";
import http from "http";
import { Server } from "socket.io";
import path from "path";
import { authRouter, verifyAdminToken, verifyToken } from "./auth";
import { listingsRouter } from "./listings";
import { appointmentsRouter } from "./appointments";
import { messagesRouter } from "./messages";
import { geoRouter } from "./geo";
import { adminRouter } from "./admin";
import { supportRouter } from "./support";
import { reportsRouter } from "./reports";
import { isConfigAdminEmail, syncConfiguredAdmins } from "./adminEmails";
import { getActiveBanForUser } from "./sanctions";
import { prisma } from "./db";
import { errorHandler } from "./middleware/errorHandler";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.CLIENT_URL || "http://localhost:5173" },
});

app.use(cors({ origin: process.env.CLIENT_URL || "http://localhost:5173" }));
app.use(express.json({ limit: "1mb" }));
app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));

app.use("/api/auth", authRouter);
app.use("/api/listings", listingsRouter);
app.use("/api/appointments", appointmentsRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/geo", geoRouter);
app.use("/api/admin", adminRouter);
app.use("/api/support", supportRouter);
app.use("/api/reports", reportsRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Endpoint not found" });
});

app.use(errorHandler);

// Verify JWT and active ban status on every Socket.IO handshake and bind socket to that user's or admin's room
io.use(async (socket, next) => {
  const authToken = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : "";
  const headerAuth =
    typeof socket.handshake.headers?.authorization === "string" ? socket.handshake.headers.authorization : "";
  const rawToken = authToken || headerAuth.replace(/^Bearer\s+/i, "");
  const scope = socket.handshake.auth?.scope === "admin" ? "admin" : "user";

  if (!rawToken.trim()) {
    return next(new Error("Unauthorized"));
  }

  try {
    if (scope === "admin") {
      const adminToken = verifyAdminToken(rawToken.trim());
      const dbAdmin = await prisma.user.findUnique({
        where: { id: adminToken.id },
        select: {
          id: true,
          email: true,
          role: true,
          isPermanentlyBanned: true,
          bannedUntil: true,
          banReason: true,
          activeBanId: true,
        },
      });
      if (!dbAdmin) return next(new Error("Unauthorized"));
      if (getActiveBanForUser(dbAdmin)) return next(new Error("ADMIN_BANNED"));
      if (dbAdmin.role !== "ADMIN" && !isConfigAdminEmail(dbAdmin.email)) {
        return next(new Error("Forbidden"));
      }
      socket.data.isAdmin = true;
      socket.data.adminId = dbAdmin.id;
      return next();
    }

    const tokenUser = verifyToken(rawToken.trim());
    const dbUser = await prisma.user.findUnique({
      where: { id: tokenUser.id },
      select: {
        id: true,
        isPermanentlyBanned: true,
        bannedUntil: true,
        banReason: true,
        activeBanId: true,
      },
    });
    if (!dbUser) {
      return next(new Error("Unauthorized"));
    }
    if (getActiveBanForUser(dbUser)) {
      return next(new Error("USER_BANNED"));
    }
    socket.data.userId = dbUser.id;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

io.on("connection", (socket) => {
  if (socket.data.isAdmin && typeof socket.data.adminId === "number") {
    socket.join("admins");
    socket.join("admin_" + socket.data.adminId);
    return;
  }

  const userId = socket.data.userId as number | undefined;
  if (!userId) {
    socket.disconnect(true);
    return;
  }
  socket.join("user_" + userId);

  const parseChatViewRoom = (payload: unknown): string | null => {
    if (!payload || typeof payload !== "object") return null;
    const { listingId, otherUserId } = payload as { listingId?: unknown; otherUserId?: unknown };
    const lid = typeof listingId === "number" ? listingId : Number(listingId);
    const oid = typeof otherUserId === "number" ? otherUserId : Number(otherUserId);
    if (!Number.isInteger(lid) || lid < 0 || !Number.isInteger(oid) || oid <= 0) return null;
    return `chat_view_${userId}_${lid}_${oid}`;
  };

  socket.on("chat:active", (payload) => {
    const room = parseChatViewRoom(payload);
    if (room) socket.join(room);
  });

  socket.on("chat:inactive", (payload) => {
    const room = parseChatViewRoom(payload);
    if (room) socket.leave(room);
  });
});

app.set("io", io); // To access io from routers

const PORT = Number(process.env.PORT) || 4000;
server.listen(PORT, () => {
  console.log(`API running on :${PORT}`);
  syncConfiguredAdmins().catch((err) => {
    console.error("[adminEmails] Startup sync failed:", err);
  });
});
