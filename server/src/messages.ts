import { Router } from "express";
import { prisma } from "./db";
import { getUser, requireAuth } from "./auth";
import { AppError, asyncHandler, parseNonNegativeInt, parsePositiveInt } from "./middleware/errorHandler";
import { validateMessageInput } from "./validation";
import { getEmailProvider } from "./providers/email";
import { getActiveBanForUser } from "./sanctions";

export const messagesRouter = Router();

// Prevent email spam when a user sends multiple rapid messages in the same conversation.
// Resets automatically when the other party replies (indicating they have seen the conversation).
const MESSAGE_EMAIL_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const lastMessageEmailSentAt = new Map<string, number>();

function messageEmailKey(senderId: number, receiverId: number, listingId: number | null): string {
  return `${senderId}:${receiverId}:${listingId ?? 0}`;
}

function shouldSendMessageEmail(senderId: number, receiverId: number, listingId: number | null): boolean {
  const now = Date.now();

  // The sender is replying, so any cooldown for the reverse direction (receiver -> sender) resets
  lastMessageEmailSentAt.delete(messageEmailKey(receiverId, senderId, listingId));

  // Periodic cleanup to keep the in-memory map bounded
  if (lastMessageEmailSentAt.size > 5000) {
    for (const [k, ts] of lastMessageEmailSentAt.entries()) {
      if (now - ts >= MESSAGE_EMAIL_COOLDOWN_MS) lastMessageEmailSentAt.delete(k);
    }
  }

  const key = messageEmailKey(senderId, receiverId, listingId);
  const lastSent = lastMessageEmailSentAt.get(key);
  if (lastSent !== undefined && now - lastSent < MESSAGE_EMAIL_COOLDOWN_MS) {
    return false;
  }

  lastMessageEmailSentAt.set(key, now);
  return true;
}

// Get conversations grouped by listing and other user (MUST BE BEFORE /:listingId/:otherUserId)
messagesRouter.get(
  "/conversations/list",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const userId = getUser(req).id;
    const messages = await prisma.message.findMany({
      where: { OR: [{ senderId: userId }, { receiverId: userId }] },
      include: {
        sender: { select: { id: true, name: true, isPermanentlyBanned: true, bannedUntil: true, banReason: true } },
        receiver: { select: { id: true, name: true, isPermanentlyBanned: true, bannedUntil: true, banReason: true } },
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
          otherUser: {
            id: other.id,
            name: other.name,
            isBanned: Boolean(getActiveBanForUser(other)),
          },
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

    const [messages, otherUser] = await Promise.all([
      prisma.message.findMany({
        where: {
          listingId: listingId === 0 ? null : listingId,
          OR: [
            { senderId: userId, receiverId: otherUserId },
            { senderId: otherUserId, receiverId: userId },
          ],
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.user.findUnique({
        where: { id: otherUserId },
        select: { id: true, isPermanentlyBanned: true, bannedUntil: true, banReason: true },
      }),
    ]);

    res.json({
      messages,
      otherUserBanned: Boolean(getActiveBanForUser(otherUser)),
    });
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
      prisma.user.findUnique({
        where: { id: receiverId },
        select: { id: true, name: true, email: true, isPermanentlyBanned: true, bannedUntil: true, banReason: true },
      }),
      listingId !== null
        ? prisma.listing.findUnique({ where: { id: listingId }, select: { id: true } })
        : Promise.resolve(null),
    ]);

    if (!receiver) throw new AppError(404, "Recipient user not found");
    if (getActiveBanForUser(receiver)) {
      throw new AppError(403, "Bu hesap askıya alındığı için mesaj gönderilemez.", "RECIPIENT_BANNED");
    }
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

    const receiverChatRoom = `chat_view_${receiverId}_${listingId ?? 0}_${userId}`;
    const isReceiverViewingChat = Boolean(io && (io.sockets.adapter.rooms.get(receiverChatRoom)?.size ?? 0) > 0);

    if (isReceiverViewingChat) {
      // Receiver is actively viewing this exact conversation; skip email and clear cooldowns
      lastMessageEmailSentAt.delete(messageEmailKey(userId, receiverId, listingId));
      lastMessageEmailSentAt.delete(messageEmailKey(receiverId, userId, listingId));
    } else if (receiver.email && shouldSendMessageEmail(userId, receiverId, listingId)) {
      void getEmailProvider()
        .sendNewMessageNotification({
          to: receiver.email,
          recipientName: receiver.name,
          senderName: message.sender.name,
          listingTitle: message.listing?.title ?? null,
          messagePreview: message.content,
        })
        .catch((err) => console.error("[EMAIL] New message notification failed:", err));
    }

    res.status(201).json(message);
  })
);
