import express from "express";
import cors from "cors";
import http from "http";
import { Server } from "socket.io";
import { authRouter, verifyToken } from "./auth";
import { listingsRouter } from "./listings";
import { appointmentsRouter } from "./appointments";
import { messagesRouter } from "./messages";
import { geoRouter } from "./geo";
import { errorHandler } from "./middleware/errorHandler";
import path from "path";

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

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Endpoint not found" });
});

app.use(errorHandler);

// Verify JWT on every Socket.IO handshake and bind socket exclusively to that user's room
io.use((socket, next) => {
  const authToken = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : "";
  const headerAuth =
    typeof socket.handshake.headers?.authorization === "string" ? socket.handshake.headers.authorization : "";
  const rawToken = authToken || headerAuth.replace(/^Bearer\s+/i, "");

  if (!rawToken.trim()) {
    return next(new Error("Unauthorized"));
  }

  try {
    const user = verifyToken(rawToken.trim());
    socket.data.userId = user.id;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

io.on("connection", (socket) => {
  const userId = socket.data.userId as number | undefined;
  if (!userId) {
    socket.disconnect(true);
    return;
  }
  socket.join("user_" + userId);
});

app.set("io", io); // To access io from routers

server.listen(Number(process.env.PORT) || 4000, () => console.log("API running on :4000"));
