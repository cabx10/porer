import { Router } from "express";
import bcrypt from "bcryptjs";
import fs from "fs";
import path from "path";
import { Prisma } from "@prisma/client";
import { Server as SocketServer } from "socket.io";
import { prisma } from "./db";
import { getAdmin, issueAdminToken, requireAdmin } from "./auth";
import { getConfiguredAdminEmails, isConfigAdminEmail, syncConfiguredAdmins } from "./adminEmails";
import {
  activelyBannedWhere,
  ALLOWED_BAN_DURATIONS,
  buildBannedErrorPayload,
  createAuditLog,
  emitAdminEvent,
  getActiveBanForUser,
} from "./sanctions";
import { AppError, asyncHandler, parsePositiveInt } from "./middleware/errorHandler";
import { getEmailProvider } from "./providers/email";

export const adminRouter = Router();

const VALID_REPORT_STATUSES = new Set(["OPEN", "REVIEWING", "RESOLVED", "DISMISSED"]);
const VALID_TICKET_STATUSES = new Set(["OPEN", "IN_PROGRESS", "ANSWERED", "CLOSED"]);
const VALID_SANCTION_SOURCES = new Set(["LISTING", "MESSAGE", "REPORT", "MANUAL"]);

function parsePagination(query: Record<string, unknown>, defaultLimit = 20, maxLimit = 100) {
  const rawPage = Number(query.page);
  const rawLimit = Number(query.limit);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxLimit) : defaultLimit;
  return { page, limit, skip: (page - 1) * limit };
}

function notifyConversationPeersOfBanChange(io: SocketServer | undefined, targetUserId: number, isBanned: boolean) {
  if (!io) return;
  void (async () => {
    const msgs = await prisma.message.findMany({
      where: { OR: [{ senderId: targetUserId }, { receiverId: targetUserId }] },
      select: { senderId: true, receiverId: true },
    });
    const peerIds = new Set<number>();
    for (const m of msgs) {
      const peerId = m.senderId === targetUserId ? m.receiverId : m.senderId;
      if (peerId !== targetUserId) peerIds.add(peerId);
    }
    for (const peerId of peerIds) {
      io.to("user_" + peerId).emit("user_ban_status_changed", { userId: targetUserId, isBanned });
    }
  })().catch((err) => console.error("[SOCKET] Failed to notify peers of ban status change:", err));
}

// ==========================================
// Admin Authentication (Isolated Session)
// ==========================================

adminRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const rawEmail = typeof req.body?.email === "string" ? req.body.email.trim() : "";
    const rawPassword = typeof req.body?.password === "string" ? req.body.password : "";
    if (!rawEmail || !rawPassword) {
      throw new AppError(401, "E-posta veya şifre hatalı", "INVALID_CREDENTIALS");
    }

    let user = await prisma.user.findFirst({
      where: { email: { equals: rawEmail, mode: "insensitive" } },
    });

    if (!user || !(await bcrypt.compare(rawPassword, user.password))) {
      throw new AppError(401, "E-posta veya şifre hatalı", "INVALID_CREDENTIALS");
    }

    const activeBan = getActiveBanForUser(user);
    if (activeBan) {
      throw new AppError(403, "Bu hesap askıya alınmış", "ADMIN_BANNED");
    }

    // Automatically promote if listed in server/src/adminEmails.ts
    if (user.role !== "ADMIN" && isConfigAdminEmail(user.email)) {
      user = await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
    }

    if (user.role !== "ADMIN") {
      throw new AppError(403, "Bu hesabın admin paneline erişim yetkisi yok", "ADMIN_REQUIRED");
    }

    res.json(issueAdminToken(user));
  })
);

adminRouter.get(
  "/me",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const admin = await prisma.user.findUnique({
      where: { id: getAdmin(req).id },
      select: { id: true, name: true, email: true, phone: true, role: true },
    });
    if (!admin) throw new AppError(401, "Admin session invalid");
    res.json({
      admin: {
        ...admin,
        isConfigAdmin: isConfigAdminEmail(admin.email),
      },
    });
  })
);

// ==========================================
// Overview Dashboard Stats
// ==========================================

adminRouter.get(
  "/stats",
  requireAdmin(),
  asyncHandler(async (_req, res) => {
    const [
      pendingListings,
      approvedListings,
      rejectedListings,
      totalUsers,
      activeBans,
      openTickets,
      banAppealTickets,
      openReports,
      adminCount,
      recentLogs,
    ] = await Promise.all([
      prisma.listing.count({ where: { status: "PENDING" } }),
      prisma.listing.count({ where: { status: "APPROVED" } }),
      prisma.listing.count({ where: { status: "REJECTED" } }),
      prisma.user.count(),
      prisma.user.count({ where: activelyBannedWhere() }),
      prisma.supportTicket.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
      prisma.supportTicket.count({ where: { category: "BAN_APPEAL", status: { in: ["OPEN", "IN_PROGRESS"] } } }),
      prisma.report.count({ where: { status: { in: ["OPEN", "REVIEWING"] } } }),
      prisma.user.count({ where: { role: "ADMIN" } }),
      prisma.adminAuditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { admin: { select: { id: true, name: true, email: true } } },
      }),
    ]);

    res.json({
      counts: {
        pendingListings,
        approvedListings,
        rejectedListings,
        totalUsers,
        activeBans,
        openTickets,
        banAppealTickets,
        openReports,
        adminCount,
      },
      recentLogs,
    });
  })
);

// ==========================================
// Listings Moderation
// ==========================================

adminRouter.get(
  "/listings",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 20);
    const statusParam = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "PENDING";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: Prisma.ListingWhereInput = {};
    if (statusParam === "PENDING" || statusParam === "APPROVED" || statusParam === "REJECTED") {
      where.status = statusParam;
    }
    if (search) {
      const asInt = parsePositiveInt(search);
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
        { district: { contains: search, mode: "insensitive" } },
        { owner: { name: { contains: search, mode: "insensitive" } } },
        { owner: { email: { contains: search, mode: "insensitive" } } },
        ...(asInt ? [{ id: asInt }] : []),
      ];
    }

    const [items, total, pendingCount, approvedCount, rejectedCount] = await Promise.all([
      prisma.listing.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          owner: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              role: true,
              isPermanentlyBanned: true,
              bannedUntil: true,
              banReason: true,
              activeBanId: true,
              _count: {
                select: {
                  sanctionsReceived: { where: { type: "WARNING", revokedAt: null } },
                },
              },
            },
          },
          reviewedBy: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.listing.count({ where }),
      prisma.listing.count({ where: { status: "PENDING" } }),
      prisma.listing.count({ where: { status: "APPROVED" } }),
      prisma.listing.count({ where: { status: "REJECTED" } }),
    ]);

    res.json({
      items: items.map((item) => ({
        ...item,
        owner: {
          id: item.owner.id,
          name: item.owner.name,
          email: item.owner.email,
          phone: item.owner.phone,
          role: item.owner.role,
          activeBan: getActiveBanForUser(item.owner),
          warningCount: item.owner._count.sanctionsReceived,
        },
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      counts: { pending: pendingCount, approved: approvedCount, rejected: rejectedCount },
    });
  })
);

adminRouter.patch(
  "/listings/:id/approve",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const listingId = parsePositiveInt(req.params.id);
    if (!listingId) throw new AppError(400, "Geçersiz ilan ID");

    const existing = await prisma.listing.findUnique({
      where: { id: listingId },
      include: { owner: { select: { name: true, email: true } } },
    });
    if (!existing) throw new AppError(404, "İlan bulunamadı");

    const admin = getAdmin(req);
    const updated = await prisma.listing.update({
      where: { id: listingId },
      data: {
        status: "APPROVED",
        rejectionReason: null,
        reviewedAt: new Date(),
        reviewedById: admin.id,
      },
    });

    await createAuditLog({
      adminId: admin.id,
      action: "LISTING_APPROVED",
      targetType: "LISTING",
      targetId: listingId,
      summary: `#${listingId} "${existing.title}" ilanı onaylandı`,
    });

    if (existing.owner?.email) {
      void getEmailProvider()
        .sendListingModerationNotification({
          to: existing.owner.email,
          recipientName: existing.owner.name,
          listingId,
          listingTitle: existing.title,
          action: "APPROVED",
        })
        .catch((err) => console.error("[EMAIL] Listing approved notification failed:", err));
    }

    emitAdminEvent(req.app.get("io"), {
      type: "listing_updated",
      scope: "listings",
      entityId: listingId,
    });

    res.json(updated);
  })
);

adminRouter.patch(
  "/listings/:id/reject",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const listingId = parsePositiveInt(req.params.id);
    if (!listingId) throw new AppError(400, "Geçersiz ilan ID");

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (reason.length < 3 || reason.length > 1000) {
      throw new AppError(400, "Red sebebi en az 3 karakter olmalıdır");
    }

    const existing = await prisma.listing.findUnique({
      where: { id: listingId },
      include: { owner: { select: { name: true, email: true } } },
    });
    if (!existing) throw new AppError(404, "İlan bulunamadı");

    const admin = getAdmin(req);
    const updated = await prisma.listing.update({
      where: { id: listingId },
      data: {
        status: "REJECTED",
        rejectionReason: reason,
        reviewedAt: new Date(),
        reviewedById: admin.id,
      },
    });

    await createAuditLog({
      adminId: admin.id,
      action: "LISTING_REJECTED",
      targetType: "LISTING",
      targetId: listingId,
      summary: `#${listingId} "${existing.title}" ilanı reddedildi`,
      metadata: { reason },
    });

    if (existing.owner?.email) {
      void getEmailProvider()
        .sendListingModerationNotification({
          to: existing.owner.email,
          recipientName: existing.owner.name,
          listingId,
          listingTitle: existing.title,
          action: "REJECTED",
          reason,
        })
        .catch((err) => console.error("[EMAIL] Listing rejected notification failed:", err));
    }

    emitAdminEvent(req.app.get("io"), {
      type: "listing_updated",
      scope: "listings",
      entityId: listingId,
    });

    res.json(updated);
  })
);

adminRouter.delete(
  "/listings/:id",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const listingId = parsePositiveInt(req.params.id);
    if (!listingId) throw new AppError(400, "Geçersiz ilan ID");

    const existing = await prisma.listing.findUnique({
      where: { id: listingId },
      include: { owner: { select: { name: true, email: true } } },
    });
    if (!existing) throw new AppError(404, "İlan bulunamadı");

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    await prisma.listing.delete({ where: { id: listingId } });

    if (existing.photos && existing.photos.length > 0) {
      setTimeout(() => {
        existing.photos.forEach((photo) => {
          const filePath = path.join(process.cwd(), photo.replace(/^\//, ""));
          if (fs.existsSync(filePath)) {
            try {
              fs.unlinkSync(filePath);
            } catch (e) {
              console.error("Error deleting photo:", e);
            }
          }
        });
      }, 60 * 1000);
    }

    const admin = getAdmin(req);
    await createAuditLog({
      adminId: admin.id,
      action: "LISTING_DELETED",
      targetType: "LISTING",
      targetId: listingId,
      summary: `#${listingId} "${existing.title}" ilanı admin tarafından silindi`,
      metadata: reason ? { reason } : undefined,
    });

    if (existing.owner?.email) {
      void getEmailProvider()
        .sendListingModerationNotification({
          to: existing.owner.email,
          recipientName: existing.owner.name,
          listingId,
          listingTitle: existing.title,
          action: "DELETED",
          reason: reason || undefined,
        })
        .catch((err) => console.error("[EMAIL] Listing deleted notification failed:", err));
    }

    emitAdminEvent(req.app.get("io"), {
      type: "listing_updated",
      scope: "listings",
      entityId: listingId,
    });

    res.json({ ok: true });
  })
);

// ==========================================
// Users & Sanctions (Warnings / Bans / Unban)
// ==========================================

adminRouter.get(
  "/users",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 20);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const filter = typeof req.query.filter === "string" ? req.query.filter.trim().toUpperCase() : "ALL";

    const andConditions: Prisma.UserWhereInput[] = [];
    if (search) {
      const asInt = parsePositiveInt(search);
      andConditions.push({
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
          { phone: { contains: search, mode: "insensitive" } },
          ...(asInt ? [{ id: asInt }] : []),
        ],
      });
    }
    if (filter === "BANNED") {
      andConditions.push(activelyBannedWhere());
    } else if (filter === "WARNED") {
      andConditions.push({
        sanctionsReceived: { some: { type: "WARNING", revokedAt: null } },
      });
    } else if (filter === "ADMINS") {
      andConditions.push({ role: "ADMIN" });
    }

    const where: Prisma.UserWhereInput = andConditions.length > 0 ? { AND: andConditions } : {};

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          createdAt: true,
          isPermanentlyBanned: true,
          bannedUntil: true,
          banReason: true,
          activeBanId: true,
          _count: {
            select: {
              listings: true,
              sanctionsReceived: { where: { type: "WARNING", revokedAt: null } },
              reportsReceived: { where: { status: { in: ["OPEN", "REVIEWING"] } } },
            },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    res.json({
      items: users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        isConfigAdmin: isConfigAdminEmail(u.email),
        createdAt: u.createdAt,
        activeBan: getActiveBanForUser(u),
        listingCount: u._count.listings,
        warningCount: u._count.sanctionsReceived,
        openReportCount: u._count.reportsReceived,
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

adminRouter.get(
  "/users/:id",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const userId = parsePositiveInt(req.params.id);
    if (!userId) throw new AppError(400, "Geçersiz kullanıcı ID");

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        createdAt: true,
        isPermanentlyBanned: true,
        bannedUntil: true,
        banReason: true,
        activeBanId: true,
        listings: {
          orderBy: { createdAt: "desc" },
          take: 25,
          select: {
            id: true,
            title: true,
            type: true,
            price: true,
            city: true,
            district: true,
            status: true,
            rejectionReason: true,
            photos: true,
            createdAt: true,
          },
        },
        sentMessages: {
          orderBy: { createdAt: "desc" },
          take: 30,
          include: {
            receiver: { select: { id: true, name: true, email: true } },
            listing: { select: { id: true, title: true } },
          },
        },
        sanctionsReceived: {
          orderBy: { createdAt: "desc" },
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
            revokedBy: { select: { id: true, name: true, email: true } },
          },
        },
        reportsReceived: {
          orderBy: { createdAt: "desc" },
          take: 20,
          include: {
            reporter: { select: { id: true, name: true, email: true } },
            listing: { select: { id: true, title: true } },
          },
        },
        supportTickets: {
          orderBy: { updatedAt: "desc" },
          take: 15,
          select: { id: true, subject: true, category: true, status: true, createdAt: true, updatedAt: true },
        },
      },
    });

    if (!user) throw new AppError(404, "Kullanıcı bulunamadı");

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      isConfigAdmin: isConfigAdminEmail(user.email),
      createdAt: user.createdAt,
      activeBan: getActiveBanForUser(user),
      listings: user.listings,
      recentSentMessages: user.sentMessages,
      sanctions: user.sanctionsReceived,
      reportsReceived: user.reportsReceived,
      supportTickets: user.supportTickets,
    });
  })
);

adminRouter.post(
  "/users/:id/warn",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const targetUserId = parsePositiveInt(req.params.id);
    if (!targetUserId) throw new AppError(400, "Geçersiz kullanıcı ID");

    const admin = getAdmin(req);
    if (targetUserId === admin.id) {
      throw new AppError(400, "Kendinize uyarı veremezsiniz");
    }

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    const rawSource = typeof req.body?.sourceType === "string" ? req.body.sourceType.trim().toUpperCase() : "MANUAL";
    const sourceType = VALID_SANCTION_SOURCES.has(rawSource) ? rawSource : "MANUAL";
    const sourceId = req.body?.sourceId ? parsePositiveInt(req.body.sourceId) : null;

    if (reason.length < 3 || reason.length > 1000) {
      throw new AppError(400, "Uyarı sebebi en az 3 karakter olmalıdır");
    }

    const target = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!target) throw new AppError(404, "Kullanıcı bulunamadı");

    const sanction = await prisma.userSanction.create({
      data: {
        userId: targetUserId,
        createdById: admin.id,
        type: "WARNING",
        reason,
        sourceType,
        sourceId,
      },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
      },
    });

    // Notify online user immediately via Socket.IO
    const io = req.app.get("io") as SocketServer | undefined;
    if (io) {
      io.to("user_" + targetUserId).emit("account_warning", {
        id: sanction.id,
        reason: sanction.reason,
        sourceType: sanction.sourceType,
        sourceId: sanction.sourceId,
        createdAt: sanction.createdAt,
      });
    }

    await createAuditLog({
      adminId: admin.id,
      action: "USER_WARNED",
      targetType: "USER",
      targetId: targetUserId,
      summary: `${target.name} (${target.email}) kullanıcısına uyarı verildi`,
      metadata: { sanctionId: sanction.id, reason, sourceType, sourceId },
    });

    if (target.email) {
      void getEmailProvider()
        .sendSanctionNotification({
          to: target.email,
          recipientName: target.name,
          action: "WARNING",
          reason,
        })
        .catch((err) => console.error("[EMAIL] Warning notification failed:", err));
    }

    emitAdminEvent(io, {
      type: "user_sanctioned",
      scope: "users",
      entityId: targetUserId,
    });

    res.status(201).json(sanction);
  })
);

adminRouter.post(
  "/users/:id/ban",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const targetUserId = parsePositiveInt(req.params.id);
    if (!targetUserId) throw new AppError(400, "Geçersiz kullanıcı ID");

    const admin = getAdmin(req);
    if (targetUserId === admin.id) {
      throw new AppError(400, "Kendinizi banlayamazsınız");
    }

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    const isPermanent = req.body?.isPermanent === true;
    const durationDaysRaw = req.body?.durationDays !== undefined && req.body?.durationDays !== null ? Number(req.body.durationDays) : null;
    const rawSource = typeof req.body?.sourceType === "string" ? req.body.sourceType.trim().toUpperCase() : "MANUAL";
    const sourceType = VALID_SANCTION_SOURCES.has(rawSource) ? rawSource : "MANUAL";
    const sourceId = req.body?.sourceId ? parsePositiveInt(req.body.sourceId) : null;

    if (reason.length < 3 || reason.length > 1000) {
      throw new AppError(400, "Ban sebebi en az 3 karakter olmalıdır");
    }

    if (!isPermanent) {
      if (durationDaysRaw === null || !(ALLOWED_BAN_DURATIONS as readonly number[]).includes(durationDaysRaw)) {
        throw new AppError(400, `Geçerli ban süreleri: ${ALLOWED_BAN_DURATIONS.join(", ")} gün veya kalıcı (perma)`);
      }
    }

    const target = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!target) throw new AppError(404, "Kullanıcı bulunamadı");

    if (target.role === "ADMIN" || isConfigAdminEmail(target.email)) {
      throw new AppError(400, "Admin yetkisine sahip kullanıcı banlanamaz. Önce admin yetkisini kaldırın.");
    }

    const now = new Date();
    const expiresAt = isPermanent ? null : new Date(now.getTime() + (durationDaysRaw as number) * 24 * 60 * 60 * 1000);

    const { sanction, updatedUser } = await prisma.$transaction(async (tx) => {
      // Mark any prior active ban as superseded/revoked cleanly
      if (target.activeBanId) {
        await tx.userSanction.updateMany({
          where: { id: target.activeBanId, revokedAt: null },
          data: { revokedAt: now, revokedById: admin.id, revokeReason: "Yeni ban ile güncellendi" },
        });
      }

      const createdSanction = await tx.userSanction.create({
        data: {
          userId: targetUserId,
          createdById: admin.id,
          type: "BAN",
          durationDays: isPermanent ? null : (durationDaysRaw as number),
          isPermanent,
          reason,
          sourceType,
          sourceId,
          expiresAt,
        },
        include: {
          createdBy: { select: { id: true, name: true, email: true } },
        },
      });

      const u = await tx.user.update({
        where: { id: targetUserId },
        data: {
          isPermanentlyBanned: isPermanent,
          bannedUntil: expiresAt,
          banReason: reason,
          activeBanId: createdSanction.id,
        },
      });

      return { sanction: createdSanction, updatedUser: u };
    });

    const activeBan = getActiveBanForUser(updatedUser);

    // Kick any live Socket.IO session immediately and send full ban modal payload + appealToken
    const io = req.app.get("io") as SocketServer | undefined;
    if (io && activeBan) {
      const payload = buildBannedErrorPayload(updatedUser, activeBan);
      io.to("user_" + targetUserId).emit("account_banned", payload);
      setTimeout(() => {
        io.in("user_" + targetUserId).disconnectSockets(true);
        io.in("admin_" + targetUserId).disconnectSockets(true);
      }, 300);
      notifyConversationPeersOfBanChange(io, targetUserId, true);
    }

    const durationLabel = isPermanent ? "Kalıcı (Perma)" : `${durationDaysRaw} gün`;
    await createAuditLog({
      adminId: admin.id,
      action: "USER_BANNED",
      targetType: "USER",
      targetId: targetUserId,
      summary: `${target.name} (${target.email}) kullanıcısına ${durationLabel} ban verildi`,
      metadata: { sanctionId: sanction.id, durationDays: durationDaysRaw, isPermanent, reason, sourceType, sourceId },
    });

    if (target.email) {
      void getEmailProvider()
        .sendSanctionNotification({
          to: target.email,
          recipientName: target.name,
          action: "BAN",
          reason,
          isPermanent,
          durationDays: isPermanent ? null : durationDaysRaw,
          expiresAt,
        })
        .catch((err) => console.error("[EMAIL] Ban notification failed:", err));
    }

    emitAdminEvent(io, {
      type: "user_sanctioned",
      scope: "users",
      entityId: targetUserId,
    });

    res.status(201).json({ sanction, activeBan });
  })
);

adminRouter.post(
  "/users/:id/unban",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const targetUserId = parsePositiveInt(req.params.id);
    if (!targetUserId) throw new AppError(400, "Geçersiz kullanıcı ID");

    const revokeReason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    const target = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!target) throw new AppError(404, "Kullanıcı bulunamadı");

    const admin = getAdmin(req);
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.userSanction.updateMany({
        where: {
          userId: targetUserId,
          type: "BAN",
          revokedAt: null,
          OR: [{ isPermanent: true }, { expiresAt: { gt: now } }],
        },
        data: {
          revokedAt: now,
          revokedById: admin.id,
          revokeReason: revokeReason || "Admin tarafından kaldırıldı",
        },
      });

      await tx.user.update({
        where: { id: targetUserId },
        data: {
          isPermanentlyBanned: false,
          bannedUntil: null,
          banReason: null,
          activeBanId: null,
        },
      });
    });

    await createAuditLog({
      adminId: admin.id,
      action: "USER_UNBANNED",
      targetType: "USER",
      targetId: targetUserId,
      summary: `${target.name} (${target.email}) kullanıcısının banı kaldırıldı`,
      metadata: revokeReason ? { revokeReason } : undefined,
    });

    const io = req.app.get("io") as SocketServer | undefined;
    notifyConversationPeersOfBanChange(io, targetUserId, false);
    emitAdminEvent(io, {
      type: "user_sanctioned",
      scope: "users",
      entityId: targetUserId,
    });

    if (target.email) {
      void getEmailProvider()
        .sendSanctionNotification({
          to: target.email,
          recipientName: target.name,
          action: "UNBAN",
          reason: revokeReason || undefined,
        })
        .catch((err) => console.error("[EMAIL] Unban notification failed:", err));
    }

    res.json({ ok: true });
  })
);

// ==========================================
// Reports (Şikayetler)
// ==========================================

adminRouter.get(
  "/reports",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 20);
    const statusParam = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "OPEN";
    const targetTypeParam = typeof req.query.targetType === "string" ? req.query.targetType.trim().toUpperCase() : "ALL";

    const where: Prisma.ReportWhereInput = {};
    if (VALID_REPORT_STATUSES.has(statusParam)) {
      where.status = statusParam;
    }
    if (targetTypeParam === "LISTING" || targetTypeParam === "MESSAGE") {
      where.targetType = targetTypeParam;
    }

    const [items, total, openCount, reviewingCount, resolvedCount] = await Promise.all([
      prisma.report.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          reporter: { select: { id: true, name: true, email: true } },
          targetUser: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              isPermanentlyBanned: true,
              bannedUntil: true,
              banReason: true,
              activeBanId: true,
            },
          },
          listing: { select: { id: true, title: true, status: true, photos: true } },
          reviewedBy: { select: { id: true, name: true } },
        },
      }),
      prisma.report.count({ where }),
      prisma.report.count({ where: { status: "OPEN" } }),
      prisma.report.count({ where: { status: "REVIEWING" } }),
      prisma.report.count({ where: { status: { in: ["RESOLVED", "DISMISSED"] } } }),
    ]);

    res.json({
      items: items.map((r) => ({
        ...r,
        targetUser: {
          id: r.targetUser.id,
          name: r.targetUser.name,
          email: r.targetUser.email,
          role: r.targetUser.role,
          activeBan: getActiveBanForUser(r.targetUser),
        },
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      counts: { open: openCount, reviewing: reviewingCount, closed: resolvedCount },
    });
  })
);

adminRouter.patch(
  "/reports/:id",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const reportId = parsePositiveInt(req.params.id);
    if (!reportId) throw new AppError(400, "Geçersiz şikayet ID");

    const status = typeof req.body?.status === "string" ? req.body.status.trim().toUpperCase() : "";
    const resolutionNote = typeof req.body?.resolutionNote === "string" ? req.body.resolutionNote.trim() : "";

    if (!VALID_REPORT_STATUSES.has(status)) {
      throw new AppError(400, "Geçersiz şikayet durumu");
    }

    const existing = await prisma.report.findUnique({ where: { id: reportId } });
    if (!existing) throw new AppError(404, "Şikayet bulunamadı");

    const admin = getAdmin(req);
    const updated = await prisma.report.update({
      where: { id: reportId },
      data: {
        status,
        resolutionNote: resolutionNote || existing.resolutionNote,
        reviewedById: admin.id,
        reviewedAt: new Date(),
      },
    });

    await createAuditLog({
      adminId: admin.id,
      action: "REPORT_UPDATED",
      targetType: "REPORT",
      targetId: reportId,
      summary: `#${reportId} şikayet durumu "${status}" olarak güncellendi`,
      metadata: { status, resolutionNote },
    });

    emitAdminEvent(req.app.get("io"), {
      type: "report_updated",
      scope: "reports",
      entityId: reportId,
    });

    res.json(updated);
  })
);

// ==========================================
// Support Tickets (Destek & Ban İtirazları)
// ==========================================

adminRouter.get(
  "/tickets",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 25);
    const statusParam = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "ALL";
    const categoryParam = typeof req.query.category === "string" ? req.query.category.trim().toUpperCase() : "ALL";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: Prisma.SupportTicketWhereInput = {};
    if (VALID_TICKET_STATUSES.has(statusParam)) {
      where.status = statusParam;
    } else if (statusParam === "ACTIVE") {
      where.status = { in: ["OPEN", "IN_PROGRESS"] };
    }
    if (categoryParam && categoryParam !== "ALL") {
      where.category = categoryParam;
    }
    if (search) {
      const asInt = parsePositiveInt(search);
      where.OR = [
        { subject: { contains: search, mode: "insensitive" } },
        { user: { name: { contains: search, mode: "insensitive" } } },
        { user: { email: { contains: search, mode: "insensitive" } } },
        ...(asInt ? [{ id: asInt }] : []),
      ];
    }

    const [items, total, openCount, answeredCount, closedCount, banAppealCount] = await Promise.all([
      prisma.supportTicket.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip,
        take: limit,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              isPermanentlyBanned: true,
              bannedUntil: true,
              banReason: true,
              activeBanId: true,
            },
          },
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { content: true, isAdminReply: true, createdAt: true },
          },
          _count: { select: { messages: true } },
        },
      }),
      prisma.supportTicket.count({ where }),
      prisma.supportTicket.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
      prisma.supportTicket.count({ where: { status: "ANSWERED" } }),
      prisma.supportTicket.count({ where: { status: "CLOSED" } }),
      prisma.supportTicket.count({ where: { category: "BAN_APPEAL", status: { in: ["OPEN", "IN_PROGRESS"] } } }),
    ]);

    res.json({
      items: items.map((t) => ({
        id: t.id,
        subject: t.subject,
        category: t.category,
        status: t.status,
        relatedSanctionId: t.relatedSanctionId,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        messageCount: t._count.messages,
        lastMessage: t.messages[0] ?? null,
        user: {
          id: t.user.id,
          name: t.user.name,
          email: t.user.email,
          activeBan: getActiveBanForUser(t.user),
        },
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      counts: { open: openCount, answered: answeredCount, closed: closedCount, banAppeals: banAppealCount },
    });
  })
);

adminRouter.get(
  "/tickets/:id",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) throw new AppError(400, "Geçersiz ticket ID");

    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            isPermanentlyBanned: true,
            bannedUntil: true,
            banReason: true,
            activeBanId: true,
          },
        },
        messages: {
          orderBy: { createdAt: "asc" },
          include: { sender: { select: { id: true, name: true, email: true } } },
        },
      },
    });
    if (!ticket) throw new AppError(404, "Destek talebi bulunamadı");

    res.json({
      ...ticket,
      user: {
        id: ticket.user.id,
        name: ticket.user.name,
        email: ticket.user.email,
        phone: ticket.user.phone,
        activeBan: getActiveBanForUser(ticket.user),
      },
    });
  })
);

adminRouter.post(
  "/tickets/:id/reply",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) throw new AppError(400, "Geçersiz ticket ID");

    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const statusRaw = typeof req.body?.status === "string" ? req.body.status.trim().toUpperCase() : "ANSWERED";
    const nextStatus = VALID_TICKET_STATUSES.has(statusRaw) ? statusRaw : "ANSWERED";

    if (content.length < 2 || content.length > 3000) {
      throw new AppError(400, "Yanıt 2 ile 3000 karakter arasında olmalıdır");
    }

    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: { user: { select: { name: true, email: true } } },
    });
    if (!ticket) throw new AppError(404, "Destek talebi bulunamadı");

    const admin = getAdmin(req);
    const [message] = await prisma.$transaction([
      prisma.supportMessage.create({
        data: {
          ticketId,
          senderId: admin.id,
          isAdminReply: true,
          content,
        },
        include: { sender: { select: { id: true, name: true, email: true } } },
      }),
      prisma.supportTicket.update({
        where: { id: ticketId },
        data: { status: nextStatus },
      }),
    ]);

    await createAuditLog({
      adminId: admin.id,
      action: "TICKET_REPLIED",
      targetType: "TICKET",
      targetId: ticketId,
      summary: `#${ticketId} "${ticket.subject}" destek talebi yanıtlandı (${nextStatus})`,
    });

    if (ticket.user?.email) {
      void getEmailProvider()
        .sendTicketReplyNotification({
          to: ticket.user.email,
          recipientName: ticket.user.name,
          ticketId,
          subject: ticket.subject,
          category: ticket.category,
          replyPreview: content,
          status: nextStatus,
        })
        .catch((err) => console.error("[EMAIL] Ticket reply notification failed:", err));
    }

    emitAdminEvent(req.app.get("io"), {
      type: "ticket_updated",
      scope: "tickets",
      entityId: ticketId,
    });

    res.status(201).json({ message, status: nextStatus });
  })
);

adminRouter.patch(
  "/tickets/:id/status",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) throw new AppError(400, "Geçersiz ticket ID");

    const status = typeof req.body?.status === "string" ? req.body.status.trim().toUpperCase() : "";
    if (!VALID_TICKET_STATUSES.has(status)) {
      throw new AppError(400, "Geçersiz ticket durumu");
    }

    const existing = await prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!existing) throw new AppError(404, "Destek talebi bulunamadı");

    const updated = await prisma.supportTicket.update({
      where: { id: ticketId },
      data: { status },
    });

    const admin = getAdmin(req);
    await createAuditLog({
      adminId: admin.id,
      action: "TICKET_STATUS_CHANGED",
      targetType: "TICKET",
      targetId: ticketId,
      summary: `#${ticketId} destek talebi durumu "${status}" yapıldı`,
    });

    emitAdminEvent(req.app.get("io"), {
      type: "ticket_updated",
      scope: "tickets",
      entityId: ticketId,
    });

    res.json(updated);
  })
);

// ==========================================
// Admin Role Management (Panel + adminEmails.ts)
// ==========================================

adminRouter.get(
  "/admins",
  requireAdmin(),
  asyncHandler(async (_req, res) => {
    // Keep DB in sync with server/src/adminEmails.ts
    await syncConfiguredAdmins();

    const admins = await prisma.user.findMany({
      where: { role: "ADMIN" },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        createdAt: true,
      },
    });

    const configuredEmails = getConfiguredAdminEmails();
    const existingLower = new Set(admins.map((a) => a.email.toLowerCase()));
    const pendingConfigEmails = configuredEmails.filter((e) => !existingLower.has(e));

    res.json({
      admins: admins.map((a) => ({
        ...a,
        isConfigAdmin: isConfigAdminEmail(a.email),
      })),
      configuredEmails,
      pendingConfigEmails,
    });
  })
);

adminRouter.post(
  "/admins",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!email || !email.includes("@")) {
      throw new AppError(400, "Geçerli bir e-posta adresi girin");
    }

    const user = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
    });
    if (!user) {
      throw new AppError(
        404,
        "Bu e-posta ile kayıtlı bir kullanıcı bulunamadı. Kullanıcının önce siteye kayıt olması veya e-postanın server/src/adminEmails.ts dosyasına eklenmesi gerekir.",
        "USER_NOT_FOUND"
      );
    }

    if (getActiveBanForUser(user)) {
      throw new AppError(400, "Aktif banı bulunan kullanıcıya admin yetkisi verilemez");
    }

    if (user.role === "ADMIN") {
      throw new AppError(409, "Bu kullanıcı zaten admin yetkisine sahip", "ALREADY_ADMIN");
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role: "ADMIN" },
      select: { id: true, name: true, email: true, phone: true, role: true, createdAt: true },
    });

    const admin = getAdmin(req);
    await createAuditLog({
      adminId: admin.id,
      action: "ADMIN_GRANTED",
      targetType: "ADMIN",
      targetId: updated.id,
      summary: `${updated.name} (${updated.email}) kullanıcısına admin yetkisi verildi`,
    });

    emitAdminEvent(req.app.get("io"), {
      type: "admin_changed",
      scope: "admins",
      entityId: updated.id,
    });

    res.status(201).json({
      ...updated,
      isConfigAdmin: isConfigAdminEmail(updated.email),
    });
  })
);

adminRouter.delete(
  "/admins/:id",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const targetId = parsePositiveInt(req.params.id);
    if (!targetId) throw new AppError(400, "Geçersiz kullanıcı ID");

    const admin = getAdmin(req);
    if (targetId === admin.id) {
      throw new AppError(400, "Kendi admin yetkinizi kaldıramazsınız");
    }

    const target = await prisma.user.findUnique({ where: { id: targetId } });
    if (!target || target.role !== "ADMIN") {
      throw new AppError(404, "Admin kullanıcı bulunamadı");
    }

    if (isConfigAdminEmail(target.email)) {
      throw new AppError(
        400,
        "Bu e-posta server/src/adminEmails.ts dosyasında sabit admin olarak tanımlı. Yetkiyi kaldırmak için önce o dosyadan silin.",
        "CONFIG_ADMIN_PROTECTED"
      );
    }

    const totalAdmins = await prisma.user.count({ where: { role: "ADMIN" } });
    if (totalAdmins <= 1) {
      throw new AppError(400, "Sistemdeki son admin yetkisi kaldırılamaz");
    }

    await prisma.user.update({
      where: { id: targetId },
      data: { role: "USER" },
    });

    await createAuditLog({
      adminId: admin.id,
      action: "ADMIN_REVOKED",
      targetType: "ADMIN",
      targetId,
      summary: `${target.name} (${target.email}) kullanıcısının admin yetkisi kaldırıldı`,
    });

    const io = req.app.get("io") as SocketServer | undefined;
    if (io) {
      io.in("admin_" + targetId).disconnectSockets(true);
    }
    emitAdminEvent(io, {
      type: "admin_changed",
      scope: "admins",
      entityId: targetId,
    });

    res.json({ ok: true });
  })
);

// ==========================================
// Audit Logs (İşlem Kayıtları)
// ==========================================

adminRouter.get(
  "/audit-logs",
  requireAdmin(),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 30);
    const action = typeof req.query.action === "string" ? req.query.action.trim().toUpperCase() : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: Prisma.AdminAuditLogWhereInput = {};
    if (action && action !== "ALL") {
      where.action = action;
    }
    if (search) {
      where.OR = [
        { summary: { contains: search, mode: "insensitive" } },
        { admin: { name: { contains: search, mode: "insensitive" } } },
        { admin: { email: { contains: search, mode: "insensitive" } } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          admin: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.adminAuditLog.count({ where }),
    ]);

    res.json({
      items,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);
