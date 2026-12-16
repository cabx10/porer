import { Router, Request } from "express";
import { prisma } from "./db";
import { getUser, requireAuth } from "./auth";
import { emitAdminEvent, getActiveBanForUser, notifyAdminsByEmail, verifyBanAppealToken } from "./sanctions";
import { AppError, asyncHandler, parsePositiveInt } from "./middleware/errorHandler";

export const supportRouter = Router();

const VALID_CATEGORIES = new Set(["LISTING", "ACCOUNT", "BAN_APPEAL", "REPORT", "TECHNICAL", "OTHER"]);

function extractAppealUserId(req: Request): number {
  const headerToken =
    typeof req.headers["x-appeal-token"] === "string"
      ? req.headers["x-appeal-token"].trim()
      : typeof req.headers.authorization === "string" && /^Bearer\s+/i.test(req.headers.authorization)
      ? req.headers.authorization.replace(/^Bearer\s+/i, "").trim()
      : "";

  if (!headerToken) {
    throw new AppError(401, "Appeal authorization token is required", "APPEAL_TOKEN_REQUIRED");
  }

  try {
    return verifyBanAppealToken(headerToken).id;
  } catch {
    throw new AppError(401, "Appeal session expired. Please try signing in again.", "APPEAL_TOKEN_INVALID");
  }
}

// ==========================================
// Banned User Appeal Endpoints (via appealToken)
// ==========================================

supportRouter.get(
  "/ban-appeal",
  asyncHandler(async (req, res) => {
    const userId = extractAppealUserId(req);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        isPermanentlyBanned: true,
        bannedUntil: true,
        banReason: true,
        activeBanId: true,
      },
    });
    if (!user) throw new AppError(404, "User not found");

    const tickets = await prisma.supportTicket.findMany({
      where: { userId, category: "BAN_APPEAL" },
      orderBy: { updatedAt: "desc" },
      take: 5,
      include: {
        messages: {
          orderBy: { createdAt: "asc" },
          include: {
            sender: { select: { id: true, name: true } },
          },
        },
      },
    });

    res.json({
      activeBan: getActiveBanForUser(user),
      tickets,
    });
  })
);

supportRouter.post(
  "/ban-appeal",
  asyncHandler(async (req, res) => {
    const userId = extractAppealUserId(req);
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const subjectRaw = typeof req.body?.subject === "string" ? req.body.subject.trim() : "";

    if (content.length < 10) {
      throw new AppError(400, "İtiraz mesajı en az 10 karakter olmalıdır.", "CONTENT_TOO_SHORT");
    }
    if (content.length > 3000) {
      throw new AppError(400, "İtiraz mesajı en fazla 3000 karakter olabilir.", "CONTENT_TOO_LONG");
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        isPermanentlyBanned: true,
        bannedUntil: true,
        banReason: true,
        activeBanId: true,
      },
    });
    if (!user) throw new AppError(404, "User not found");

    const activeBan = getActiveBanForUser(user);
    if (!activeBan) {
      throw new AppError(400, "Hesabınızda aktif bir ban bulunmuyor. Normal giriş yapabilirsiniz.", "NOT_BANNED");
    }

    // If there is already an open/answered ban appeal ticket for this user, append to it
    const existingOpen = await prisma.supportTicket.findFirst({
      where: {
        userId,
        category: "BAN_APPEAL",
        status: { in: ["OPEN", "IN_PROGRESS", "ANSWERED"] },
      },
      orderBy: { updatedAt: "desc" },
    });

    if (existingOpen) {
      const updated = await prisma.supportTicket.update({
        where: { id: existingOpen.id },
        data: {
          status: "OPEN",
          messages: {
            create: {
              senderId: userId,
              isAdminReply: false,
              content,
            },
          },
        },
        include: {
          messages: {
            orderBy: { createdAt: "asc" },
            include: { sender: { select: { id: true, name: true } } },
          },
        },
      });
      notifyAdminsByEmail({
        kind: "BAN_APPEAL",
        actorName: user.name,
        subjectLine: `Ban İtirazına Yeni Mesaj (#${updated.id})`,
        summary: `"${updated.subject}" başlıklı ban itirazına yeni mesaj eklendi.`,
        detail: content,
        adminPath: "/admin/tickets",
        excludeUserId: userId,
      });
      emitAdminEvent(req.app.get("io"), {
        type: "ban_appeal",
        scope: "tickets",
        entityId: updated.id,
        actorName: user.name,
        title: updated.subject,
        notify: true,
      });
      return res.status(200).json(updated);
    }

    const subject = subjectRaw.slice(0, 120) || "Ban İtiraz Talebi";
    const created = await prisma.supportTicket.create({
      data: {
        userId,
        subject,
        category: "BAN_APPEAL",
        status: "OPEN",
        relatedSanctionId: activeBan.sanctionId,
        messages: {
          create: {
            senderId: userId,
            isAdminReply: false,
            content,
          },
        },
      },
      include: {
        messages: {
          orderBy: { createdAt: "asc" },
          include: { sender: { select: { id: true, name: true } } },
        },
      },
    });

    notifyAdminsByEmail({
      kind: "BAN_APPEAL",
      actorName: user.name,
      subjectLine: `Yeni Ban İtirazı (#${created.id})`,
      summary: `"${created.subject}" başlıklı yeni bir ban itirazı gönderildi.`,
      detail: content,
      adminPath: "/admin/tickets",
      excludeUserId: userId,
    });
    emitAdminEvent(req.app.get("io"), {
      type: "ban_appeal",
      scope: "tickets",
      entityId: created.id,
      actorName: user.name,
      title: created.subject,
      notify: true,
    });

    res.status(201).json(created);
  })
);

// ==========================================
// Regular Signed-in User Support Ticket Routes
// ==========================================

supportRouter.get(
  "/tickets",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const userId = getUser(req).id;
    const tickets = await prisma.supportTicket.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      include: {
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { content: true, isAdminReply: true, createdAt: true },
        },
        _count: { select: { messages: true } },
      },
    });

    res.json(
      tickets.map((t) => ({
        id: t.id,
        subject: t.subject,
        category: t.category,
        status: t.status,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        messageCount: t._count.messages,
        lastMessage: t.messages[0] ?? null,
      }))
    );
  })
);

supportRouter.post(
  "/tickets",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const userId = getUser(req).id;
    const subject = typeof req.body?.subject === "string" ? req.body.subject.trim() : "";
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const rawCat = typeof req.body?.category === "string" ? req.body.category.trim().toUpperCase() : "OTHER";
    const category = VALID_CATEGORIES.has(rawCat) ? rawCat : "OTHER";

    if (subject.length < 3 || subject.length > 140) {
      throw new AppError(400, "Konu 3 ile 140 karakter arasında olmalıdır.");
    }
    if (content.length < 10 || content.length > 3000) {
      throw new AppError(400, "Mesaj 10 ile 3000 karakter arasında olmalıdır.");
    }

    const ticket = await prisma.supportTicket.create({
      data: {
        userId,
        subject,
        category,
        status: "OPEN",
        messages: {
          create: {
            senderId: userId,
            isAdminReply: false,
            content,
          },
        },
      },
      include: {
        messages: {
          orderBy: { createdAt: "asc" },
          include: { sender: { select: { id: true, name: true } } },
        },
      },
    });

    notifyAdminsByEmail({
      kind: "NEW_TICKET",
      actorName: ticket.messages[0]?.sender?.name || "Kullanıcı",
      subjectLine: `Yeni Destek Talebi (#${ticket.id}) — ${ticket.subject}`,
      summary: `${ticket.category} kategorisinde yeni bir destek talebi açıldı.`,
      detail: content,
      adminPath: "/admin/tickets",
      excludeUserId: userId,
    });
    emitAdminEvent(req.app.get("io"), {
      type: "ticket_created",
      scope: "tickets",
      entityId: ticket.id,
      actorName: ticket.messages[0]?.sender?.name || undefined,
      title: ticket.subject,
      notify: true,
    });

    res.status(201).json(ticket);
  })
);

supportRouter.get(
  "/tickets/:id",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) throw new AppError(400, "Invalid ticket ID");

    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        messages: {
          orderBy: { createdAt: "asc" },
          include: { sender: { select: { id: true, name: true } } },
        },
      },
    });

    if (!ticket || ticket.userId !== getUser(req).id) {
      throw new AppError(404, "Destek talebi bulunamadı");
    }

    res.json(ticket);
  })
);

supportRouter.post(
  "/tickets/:id/messages",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) throw new AppError(400, "Invalid ticket ID");

    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (content.length < 2 || content.length > 3000) {
      throw new AppError(400, "Mesaj 2 ile 3000 karakter arasında olmalıdır.");
    }

    const userId = getUser(req).id;
    const ticket = await prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!ticket || ticket.userId !== userId) {
      throw new AppError(404, "Destek talebi bulunamadı");
    }
    if (ticket.status === "CLOSED") {
      throw new AppError(400, "Kapalı destek talebine yanıt verilemez. Yeni bir talep oluşturabilirsiniz.");
    }

    const [message] = await prisma.$transaction([
      prisma.supportMessage.create({
        data: {
          ticketId,
          senderId: userId,
          isAdminReply: false,
          content,
        },
        include: { sender: { select: { id: true, name: true } } },
      }),
      prisma.supportTicket.update({
        where: { id: ticketId },
        data: { status: "OPEN" },
      }),
    ]);

    notifyAdminsByEmail({
      kind: ticket.category === "BAN_APPEAL" ? "BAN_APPEAL" : "NEW_TICKET",
      actorName: message.sender.name,
      subjectLine: `Destek Talebine Yeni Yanıt (#${ticket.id}) — ${ticket.subject}`,
      summary: `"${ticket.subject}" başlıklı destek talebine kullanıcı tarafından yeni yanıt eklendi.`,
      detail: content,
      adminPath: "/admin/tickets",
      excludeUserId: userId,
    });
    emitAdminEvent(req.app.get("io"), {
      type: ticket.category === "BAN_APPEAL" ? "ban_appeal" : "ticket_reply",
      scope: "tickets",
      entityId: ticket.id,
      actorName: message.sender.name,
      title: ticket.subject,
      notify: true,
    });

    res.status(201).json(message);
  })
);
