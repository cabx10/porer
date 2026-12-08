import { Router } from "express";
import { prisma } from "./db";
import { getUser, requireAuth } from "./auth";
import { AppError, asyncHandler, parseNonNegativeInt, parsePositiveInt } from "./middleware/errorHandler";
import { validateMessageInput } from "./validation";

export const messagesRouter = Router();

// Get conversations grouped by listing and other user (MUST BE BEFORE /:listingId/:otherUserId)
messagesRouter.get(
  "/conversations/list",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const userId = getUser(req).id;
    const messages = await prisma.message.findMany({
      where: { OR: [{ senderId: userId }, { receiverId: userId }] },
      include: {
        sender: { select: { id: true, name: true } },
        receiver: { select: { id: true, name: true } },
        listing: { select: { id: true, title: true, photos: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const convMap = new Map();
    messages.forEach((m) => {
      const listingId = m.listingId || 0;
      const other = m.senderId === userId ? m.receiver : m.sender;
      const key = `${listingId}_${other.id}`;
      if (!convMap.has(key)) {
        convMap.set(key, {
          listingId,
          listingTitle: m.listing?.title || "Genel Mesajlar",
          listingPhoto: m.listing?.photos?.[0],
          otherUser: other,
          lastMessage: m.content,
          date: m.createdAt,
        });
      }
    });

    res.json(Array.from(convMap.values()));
  })
);

// Get conversation history for a specific listing and user
messagesRouter.get(
  "/:listingId/:otherUserId",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const userId = getUser(req).id;
    const listingId = parseNonNegativeInt(req.params.listingId);
    const otherUserId = parsePositiveInt(req.params.otherUserId);

    if (listingId === null || otherUserId === null) {
      throw new AppError(400, "Invalid listingId or otherUserId");
    }

    const messages = await prisma.message.findMany({
      where: {
        listingId: listingId === 0 ? null : listingId,
        OR: [
          { senderId: userId, receiverId: otherUserId },
          { senderId: otherUserId, receiverId: userId },
        ],
      },
      orderBy: { createdAt: "asc" },
    });
    res.json(messages);
  })
);

// Send a message
messagesRouter.post(
  "/",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const userId = getUser(req).id;
    const { receiverId, content, listingId } = validateMessageInput((req.body ?? {}) as Record<string, unknown>);

    if (receiverId === userId) {
      throw new AppError(400, "Cannot send a message to yourself");
    }

    const [receiver, listing] = await Promise.all([
      prisma.user.findUnique({ where: { id: receiverId }, select: { id: true } }),
      listingId !== null
        ? prisma.listing.findUnique({ where: { id: listingId }, select: { id: true } })
        : Promise.resolve(null),
    ]);

    if (!receiver) throw new AppError(404, "Recipient user not found");
    if (listingId !== null && !listing) throw new AppError(404, "Listing not found");

    const message = await prisma.message.create({
      data: {
        content,
        senderId: userId,
        receiverId,
        listingId,
      },
      include: {
        listing: { select: { title: true } },
        sender: { select: { id: true, name: true } },
      },
    });

    const io = req.app.get("io");
    if (io) {
      io.to("user_" + receiverId).emit("new_message", message);
    }

    res.status(201).json(message);
  })
);
