import { Router } from "express";
import { prisma } from "./db";
import { getUser, requireAuth } from "./auth";
import { AppError, asyncHandler, parsePositiveInt } from "./middleware/errorHandler";
import { emitAdminEvent, notifyAdminsByEmail } from "./sanctions";

export const reportsRouter = Router();

reportsRouter.post(
  "/",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const reporterId = getUser(req).id;
    const targetType = typeof req.body?.targetType === "string" ? req.body.targetType.trim().toUpperCase() : "";
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    const details = typeof req.body?.details === "string" ? req.body.details.trim() : "";

    if (targetType !== "LISTING" && targetType !== "MESSAGE") {
      throw new AppError(400, "Geçersiz şikayet türü (LISTING veya MESSAGE olmalıdır)");
    }
    if (reason.length < 3 || reason.length > 150) {
      throw new AppError(400, "Şikayet sebebi seçilmeli veya en az 3 karakter olmalıdır");
    }
    if (details.length > 1500) {
      throw new AppError(400, "Açıklama en fazla 1500 karakter olabilir");
    }

    if (targetType === "LISTING") {
      const listingId = parsePositiveInt(req.body?.listingId);
      if (!listingId) throw new AppError(400, "Geçersiz ilan ID");

      const listing = await prisma.listing.findUnique({
        where: { id: listingId },
        select: { id: true, ownerId: true, title: true },
      });
      if (!listing) throw new AppError(404, "İlan bulunamadı");
      if (listing.ownerId === reporterId) {
        throw new AppError(400, "Kendi ilanınızı şikayet edemezsiniz");
      }

      const duplicate = await prisma.report.findFirst({
        where: {
          reporterId,
          targetType: "LISTING",
          listingId,
          status: { in: ["OPEN", "REVIEWING"] },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new AppError(409, "Bu ilan için zaten açık bir şikayetiniz bulunuyor", "DUPLICATE_REPORT");
      }

      const report = await prisma.report.create({
        data: {
          reporterId,
          targetType: "LISTING",
          targetUserId: listing.ownerId,
          listingId: listing.id,
          reason,
          details: details || null,
        },
        include: { reporter: { select: { name: true } } },
      });
      const { reporter, ...reportPayload } = report;
      notifyAdminsByEmail({
        kind: "NEW_REPORT",
        actorName: reporter.name,
        subjectLine: `Yeni İlan Şikayeti (#${report.id})`,
        summary: `#${listing.id} "${listing.title}" ilanı hakkında yeni bir şikayet oluşturuldu.`,
        detail: details ? `${reason}\n${details}` : reason,
        adminPath: "/admin/reports",
        excludeUserId: reporterId,
      });
      emitAdminEvent(req.app.get("io"), {
        type: "report_created",
        scope: "reports",
        entityId: report.id,
        actorName: reporter.name,
        title: listing.title,
        notify: true,
      });
      return res.status(201).json(reportPayload);
    }

    // MESSAGE report
    const messageId = parsePositiveInt(req.body?.messageId);
    if (!messageId) throw new AppError(400, "Geçersiz mesaj ID");

    const message = await prisma.message.findUnique({
      where: { id: messageId },
      select: { id: true, senderId: true, receiverId: true, content: true, listingId: true },
    });
    if (!message) throw new AppError(404, "Mesaj bulunamadı");
    if (message.senderId !== reporterId && message.receiverId !== reporterId) {
      throw new AppError(403, "Bu mesajı şikayet etme yetkiniz yok");
    }
    if (message.senderId === reporterId) {
      throw new AppError(400, "Kendi mesajınızı şikayet edemezsiniz");
    }

    const duplicate = await prisma.report.findFirst({
      where: {
        reporterId,
        targetType: "MESSAGE",
        messageId,
        status: { in: ["OPEN", "REVIEWING"] },
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new AppError(409, "Bu mesaj için zaten açık bir şikayetiniz bulunuyor", "DUPLICATE_REPORT");
    }

    const report = await prisma.report.create({
      data: {
        reporterId,
        targetType: "MESSAGE",
        targetUserId: message.senderId,
        messageId: message.id,
        listingId: message.listingId,
        messageSnapshot: message.content.slice(0, 2000),
        reason,
        details: details || null,
      },
      include: { reporter: { select: { name: true } } },
    });

    const { reporter, ...reportPayload } = report;
    notifyAdminsByEmail({
      kind: "NEW_REPORT",
      actorName: reporter.name,
      subjectLine: `Yeni Mesaj Şikayeti (#${report.id})`,
      summary: `Bir sohbet mesajı hakkında yeni şikayet oluşturuldu (Mesaj #${message.id}).`,
      detail: details ? `${reason}\n${details}` : reason,
      adminPath: "/admin/reports",
      excludeUserId: reporterId,
    });
    emitAdminEvent(req.app.get("io"), {
      type: "report_created",
      scope: "reports",
      entityId: report.id,
      actorName: reporter.name,
      notify: true,
    });

    res.status(201).json(reportPayload);
  })
);
