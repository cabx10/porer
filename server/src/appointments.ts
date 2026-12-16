import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { getUser, requireAuth } from "./auth";
import { AppError, asyncHandler, parsePositiveInt } from "./middleware/errorHandler";
import { AppointmentEmailKind, getEmailProvider } from "./providers/email";
import { getActiveBanForUser } from "./sanctions";

export const appointmentsRouter = Router();

function notifyAppointmentByEmail(params: {
  kind: AppointmentEmailKind;
  receiverId: number;
  actorName: string;
  listingTitle?: string | null;
  date: Date;
  note?: string;
}) {
  void (async () => {
    const recipient = await prisma.user.findUnique({
      where: { id: params.receiverId },
      select: { name: true, email: true },
    });
    if (!recipient?.email) return;
    await getEmailProvider().sendAppointmentNotification({
      to: recipient.email,
      recipientName: recipient.name,
      actorName: params.actorName,
      listingTitle: params.listingTitle || "Kiralık İlan",
      kind: params.kind,
      date: params.date,
      note: params.note,
    });
  })().catch((err) => console.error("[EMAIL] Appointment notification failed:", err));
}

export const SLOT_DURATION_MINUTES = 60;
const SLOT_DURATION_MS = SLOT_DURATION_MINUTES * 60 * 1000;
const MIN_LEAD_MINUTES = 30;
const MAX_ADVANCE_DAYS = 90;
const MAX_MESSAGE_LENGTH = 500;
const MAX_RESCHEDULES_PER_PARTY = 2;

const ACTIVE_STATUSES = ["PENDING", "APPROVED", "RESCHEDULE_PROPOSED"] as const;
const MESSAGE_INCLUDE = {
  listing: { select: { title: true } },
  sender: { select: { id: true, name: true } },
} as const;

const trDateTimeFormatter = new Intl.DateTimeFormat("tr-TR", {
  weekday: "short",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Istanbul",
});

function formatTrDateTime(date: Date): string {
  return trDateTimeFormatter.format(date);
}

function buildAppointmentChatContent(
  kind: "REQUEST" | "OWNER_PROPOSAL" | "RESCHEDULE" | "APPROVED" | "REJECTED" | "CANCELLED",
  date: Date,
  note?: string
): string {
  const when = formatTrDateTime(date);
  let header: string;
  switch (kind) {
    case "REQUEST":
      header = `📅 Randevu Talebi — ${when}`;
      break;
    case "OWNER_PROPOSAL":
      header = `📅 Randevu Önerisi — ${when}`;
      break;
    case "RESCHEDULE":
      header = `🔄 Yeni Saat Önerisi — ${when}`;
      break;
    case "APPROVED":
      header = `✅ Randevu Onaylandı — ${when}`;
      break;
    case "REJECTED":
      header = `❌ Randevu Reddedildi — ${when}`;
      break;
    case "CANCELLED":
      header = `🚫 Randevu İptal Edildi — ${when}`;
      break;
  }
  return note ? `${header}\nNot: ${note}` : header;
}

function validateAppointmentDate(rawDate: unknown): Date {
  if (typeof rawDate !== "string" && !(rawDate instanceof Date)) {
    throw new AppError(400, "A valid appointment date and time is required", "INVALID_DATE");
  }
  const when = new Date(rawDate);
  if (isNaN(when.getTime())) {
    throw new AppError(400, "Invalid appointment date format", "INVALID_DATE");
  }

  const now = Date.now();
  const minTime = now + MIN_LEAD_MINUTES * 60 * 1000;
  const maxTime = now + MAX_ADVANCE_DAYS * 24 * 60 * 60 * 1000;

  if (when.getTime() < minTime) {
    throw new AppError(400, `Appointments must be scheduled at least ${MIN_LEAD_MINUTES} minutes in advance`, "DATE_TOO_SOON");
  }
  if (when.getTime() > maxTime) {
    throw new AppError(400, `Appointments can be scheduled at most ${MAX_ADVANCE_DAYS} days in advance`, "DATE_TOO_FAR");
  }
  return when;
}

function validateOptionalMessage(rawMessage: unknown): string | undefined {
  if (rawMessage === undefined || rawMessage === null) return undefined;
  if (typeof rawMessage !== "string") {
    throw new AppError(400, "Message must be a text string");
  }
  const trimmed = rawMessage.trim();
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    throw new AppError(400, `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters`, "MESSAGE_TOO_LONG");
  }
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Checks whether an APPROVED appointment for the same listing overlaps with
 * a 60-minute viewing slot starting at `targetDate`.
 * Intervals [t1, t1 + 60m) and [t2, t2 + 60m) overlap iff t2 is strictly in (t1 - 60m, t1 + 60m).
 */
async function findApprovedConflict(
  tx: Prisma.TransactionClient,
  listingId: number,
  targetDate: Date,
  excludeAppointmentId?: number
) {
  const windowStart = new Date(targetDate.getTime() - SLOT_DURATION_MS);
  const windowEnd = new Date(targetDate.getTime() + SLOT_DURATION_MS);

  return tx.appointment.findFirst({
    where: {
      listingId,
      status: "APPROVED",
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      date: {
        gt: windowStart,
        lt: windowEnd,
      },
    },
    select: { id: true, date: true },
  });
}

// Get upcoming booked (APPROVED) viewing slots for a listing (no personal info exposed)
appointmentsRouter.get(
  "/listing/:listingId/booked",
  asyncHandler(async (req, res) => {
    const listingId = parsePositiveInt(req.params.listingId);
    if (!listingId) throw new AppError(400, "Invalid listing ID");

    const listing = await prisma.listing.findUnique({ where: { id: listingId }, select: { id: true } });
    if (!listing) throw new AppError(404, "Listing not found");

    const booked = await prisma.appointment.findMany({
      where: {
        listingId,
        status: "APPROVED",
        date: { gte: new Date() },
      },
      select: { date: true },
      orderBy: { date: "asc" },
    });

    res.json({
      slotDurationMinutes: SLOT_DURATION_MINUTES,
      booked: booked.map((b) => b.date),
    });
  })
);

// Get active appointment context between current user and another user for a specific listing (used inside ChatBox)
appointmentsRouter.get(
  "/context/:listingId/:otherUserId",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const userId = getUser(req).id;
    const listingId = parsePositiveInt(req.params.listingId);
    const otherUserId = parsePositiveInt(req.params.otherUserId);
    if (!listingId || !otherUserId) throw new AppError(400, "Invalid listingId or otherUserId");

    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true, title: true, ownerId: true },
    });
    if (!listing) throw new AppError(404, "Listing not found");

    let role: "OWNER" | "SEEKER" | null = null;
    let seekerId: number | null = null;

    if (listing.ownerId === userId && otherUserId !== userId) {
      role = "OWNER";
      seekerId = otherUserId;
    } else if (listing.ownerId === otherUserId && userId !== otherUserId) {
      role = "SEEKER";
      seekerId = userId;
    }

    const now = new Date();
    const [appointment, booked] = await Promise.all([
      seekerId
        ? prisma.appointment.findFirst({
            where: {
              listingId,
              seekerId,
              status: { in: [...ACTIVE_STATUSES] },
              OR: [{ date: { gt: now } }, { proposedDate: { gt: now } }],
            },
            include: {
              listing: { select: { id: true, title: true, ownerId: true } },
              seeker: { select: { id: true, name: true, email: true } },
            },
            orderBy: { createdAt: "desc" },
          })
        : Promise.resolve(null),
      prisma.appointment.findMany({
        where: { listingId, status: "APPROVED", date: { gte: now } },
        select: { date: true },
        orderBy: { date: "asc" },
      }),
    ]);

    res.json({
      role,
      appointment,
      slotDurationMinutes: SLOT_DURATION_MINUTES,
      booked: booked.map((b) => b.date),
    });
  })
);

// User requests a viewing (or listing owner proposes a viewing to a specific seeker from chat)
appointmentsRouter.post(
  "/",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const listingId = parsePositiveInt(req.body?.listingId);
    if (!listingId) throw new AppError(400, "Valid listingId is required");

    const requestedSeekerId =
      req.body?.seekerId !== undefined && req.body?.seekerId !== null && req.body?.seekerId !== ""
        ? parsePositiveInt(req.body.seekerId)
        : null;
    if (req.body?.seekerId !== undefined && req.body?.seekerId !== null && req.body?.seekerId !== "" && !requestedSeekerId) {
      throw new AppError(400, "Invalid seekerId");
    }

    const when = validateAppointmentDate(req.body?.date);
    const message = validateOptionalMessage(req.body?.message);
    const userId = getUser(req).id;

    const { created, chatMessage, receiverId, emailKind } = await prisma.$transaction(async (tx) => {
      const listing = await tx.listing.findUnique({
        where: { id: listingId },
        select: { id: true, ownerId: true, title: true },
      });
      if (!listing) throw new AppError(404, "Listing not found");

      const isOwnerInitiated = listing.ownerId === userId;
      let seekerId = userId;
      let targetReceiverId = listing.ownerId;

      if (isOwnerInitiated) {
        if (!requestedSeekerId || requestedSeekerId === userId) {
          throw new AppError(400, "Cannot request viewing for your own listing");
        }
        const seeker = await tx.user.findUnique({
          where: { id: requestedSeekerId },
          select: { id: true, isPermanentlyBanned: true, bannedUntil: true, banReason: true },
        });
        if (!seeker) throw new AppError(404, "Recipient user not found");
        if (getActiveBanForUser(seeker)) {
          throw new AppError(403, "Bu hesap askıya alındığı için randevu gönderilemez.", "RECIPIENT_BANNED");
        }
        seekerId = requestedSeekerId;
        targetReceiverId = requestedSeekerId;
      } else {
        const owner = await tx.user.findUnique({
          where: { id: listing.ownerId },
          select: { id: true, isPermanentlyBanned: true, bannedUntil: true, banReason: true },
        });
        if (getActiveBanForUser(owner)) {
          throw new AppError(403, "Bu hesap askıya alındığı için randevu gönderilemez.", "RECIPIENT_BANNED");
        }
      }

      const conflict = await findApprovedConflict(tx, listingId, when);
      if (conflict) {
        throw new AppError(
          409,
          `This time slot conflicts with an existing approved viewing (${SLOT_DURATION_MINUTES}-minute window). Please choose another time.`,
          "APPOINTMENT_CONFLICT"
        );
      }

      // Prevent duplicate active upcoming requests for the same seeker & listing
      const now = new Date();
      const duplicate = await tx.appointment.findFirst({
        where: {
          listingId,
          seekerId,
          status: { in: [...ACTIVE_STATUSES] },
          OR: [
            { date: { gt: now } },
            { proposedDate: { gt: now } },
          ],
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new AppError(
          409,
          "You already have an active viewing appointment for this listing. Use your Dashboard to reschedule or cancel it.",
          "DUPLICATE_REQUEST"
        );
      }

      const appointment = await tx.appointment.create({
        data: isOwnerInitiated
          ? {
              listingId,
              seekerId,
              date: when,
              proposedDate: when,
              proposedBy: "OWNER",
              message,
              status: "RESCHEDULE_PROPOSED",
            }
          : {
              listingId,
              seekerId,
              date: when,
              message,
              status: "PENDING",
            },
      });

      const kind: AppointmentEmailKind = isOwnerInitiated ? "OWNER_PROPOSAL" : "REQUEST";
      const chat = await tx.message.create({
        data: {
          senderId: userId,
          receiverId: targetReceiverId,
          listingId,
          content: buildAppointmentChatContent(kind, when, message),
        },
        include: MESSAGE_INCLUDE,
      });

      return { created: appointment, chatMessage: chat, receiverId: targetReceiverId, emailKind: kind };
    });

    const io = req.app.get("io");
    if (io) {
      io.to("user_" + receiverId).emit("new_message", chatMessage);
    }

    notifyAppointmentByEmail({
      kind: emailKind,
      receiverId,
      actorName: chatMessage.sender.name,
      listingTitle: chatMessage.listing?.title,
      date: when,
      note: message,
    });

    res.status(201).json({ ...created, chatMessage });
  })
);

// User: own requests (viewings requested for others' listings)
appointmentsRouter.get(
  "/mine",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const items = await prisma.appointment.findMany({
      where: { seekerId: getUser(req).id },
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            address: true,
            city: true,
            price: true,
            ownerId: true,
            owner: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { date: "asc" },
    });
    res.json(items);
  })
);

// User: incoming requests on their listings
appointmentsRouter.get(
  "/incoming",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const items = await prisma.appointment.findMany({
      where: { listing: { ownerId: getUser(req).id } },
      include: {
        listing: { select: { id: true, title: true } },
        seeker: { select: { id: true, name: true, email: true } },
      },
      orderBy: { date: "asc" },
    });
    res.json(items);
  })
);

// Owner approves / rejects a PENDING incoming request
appointmentsRouter.patch(
  "/:id",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const appointmentId = parsePositiveInt(req.params.id);
    if (!appointmentId) throw new AppError(400, "Invalid appointment ID");

    const { status } = req.body ?? {};
    if (status !== "APPROVED" && status !== "REJECTED") {
      throw new AppError(400, "Status must be APPROVED or REJECTED");
    }

    const userId = getUser(req).id;

    const { updated, chatMessage, receiverId, appointmentDate } = await prisma.$transaction(async (tx) => {
      const appointment = await tx.appointment.findUnique({
        where: { id: appointmentId },
        include: { listing: { select: { ownerId: true } } },
      });

      if (!appointment || appointment.listing.ownerId !== userId) {
        throw new AppError(404, "Appointment not found");
      }

      if (appointment.status !== "PENDING") {
        throw new AppError(409, "Only pending appointments can be approved or rejected", "INVALID_STATE");
      }

      if (status === "APPROVED") {
        if (appointment.date.getTime() <= Date.now()) {
          throw new AppError(400, "Cannot approve an appointment whose date has already passed", "DATE_PASSED");
        }

        const conflict = await findApprovedConflict(tx, appointment.listingId, appointment.date, appointment.id);
        if (conflict) {
          throw new AppError(
            409,
            `Another viewing is already approved for this listing within ${SLOT_DURATION_MINUTES} minutes of this time. Consider proposing an alternative date.`,
            "APPOINTMENT_CONFLICT"
          );
        }
      }

      const next = await tx.appointment.update({
        where: { id: appointmentId },
        data: { status, proposedDate: null, proposedBy: null },
      });

      const chat = await tx.message.create({
        data: {
          senderId: userId,
          receiverId: appointment.seekerId,
          listingId: appointment.listingId,
          content: buildAppointmentChatContent(status === "APPROVED" ? "APPROVED" : "REJECTED", appointment.date),
        },
        include: MESSAGE_INCLUDE,
      });

      return { updated: next, chatMessage: chat, receiverId: appointment.seekerId, appointmentDate: appointment.date };
    });

    const io = req.app.get("io");
    if (io) {
      io.to("user_" + receiverId).emit("new_message", chatMessage);
    }

    notifyAppointmentByEmail({
      kind: status === "APPROVED" ? "APPROVED" : "REJECTED",
      receiverId,
      actorName: chatMessage.sender.name,
      listingTitle: chatMessage.listing?.title,
      date: appointmentDate,
    });

    res.json({ ok: true, appointment: updated, chatMessage });
  })
);

// Seeker or Owner cancels an active appointment
appointmentsRouter.patch(
  "/:id/cancel",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const appointmentId = parsePositiveInt(req.params.id);
    if (!appointmentId) throw new AppError(400, "Invalid appointment ID");

    const userId = getUser(req).id;

    const { updated, chatMessage, receiverId, cancelledDate } = await prisma.$transaction(async (tx) => {
      const appointment = await tx.appointment.findUnique({
        where: { id: appointmentId },
        include: { listing: { select: { ownerId: true } } },
      });

      if (!appointment) throw new AppError(404, "Appointment not found");

      const isOwner = appointment.listing.ownerId === userId;
      const isSeeker = appointment.seekerId === userId;
      if (!isOwner && !isSeeker) throw new AppError(404, "Appointment not found");

      if (!ACTIVE_STATUSES.includes(appointment.status as (typeof ACTIVE_STATUSES)[number])) {
        throw new AppError(409, "Only active appointments can be cancelled", "INVALID_STATE");
      }

      if (appointment.status === "APPROVED" && appointment.date.getTime() <= Date.now()) {
        throw new AppError(400, "Cannot cancel an appointment that has already passed");
      }

      const next = await tx.appointment.update({
        where: { id: appointmentId },
        data: { status: "CANCELLED", proposedDate: null, proposedBy: null },
      });

      const targetReceiverId = isOwner ? appointment.seekerId : appointment.listing.ownerId;
      const targetDate = appointment.proposedDate ?? appointment.date;
      const chat = await tx.message.create({
        data: {
          senderId: userId,
          receiverId: targetReceiverId,
          listingId: appointment.listingId,
          content: buildAppointmentChatContent("CANCELLED", targetDate),
        },
        include: MESSAGE_INCLUDE,
      });

      return { updated: next, chatMessage: chat, receiverId: targetReceiverId, cancelledDate: targetDate };
    });

    const io = req.app.get("io");
    if (io) {
      io.to("user_" + receiverId).emit("new_message", chatMessage);
    }

    notifyAppointmentByEmail({
      kind: "CANCELLED",
      receiverId,
      actorName: chatMessage.sender.name,
      listingTitle: chatMessage.listing?.title,
      date: cancelledDate,
    });

    res.json({ ok: true, appointment: updated, chatMessage });
  })
);

// Owner or Seeker proposes an alternative date & time
appointmentsRouter.patch(
  "/:id/reschedule",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const appointmentId = parsePositiveInt(req.params.id);
    if (!appointmentId) throw new AppError(400, "Invalid appointment ID");

    const proposedDate = validateAppointmentDate(req.body?.date);
    const note = validateOptionalMessage(req.body?.message);
    const userId = getUser(req).id;

    const { updated, chatMessage, receiverId } = await prisma.$transaction(async (tx) => {
      const appointment = await tx.appointment.findUnique({
        where: { id: appointmentId },
        include: { listing: { select: { ownerId: true } } },
      });

      if (!appointment) throw new AppError(404, "Appointment not found");

      const isOwner = appointment.listing.ownerId === userId;
      const isSeeker = appointment.seekerId === userId;
      if (!isOwner && !isSeeker) throw new AppError(404, "Appointment not found");

      if (!ACTIVE_STATUSES.includes(appointment.status as (typeof ACTIVE_STATUSES)[number])) {
        throw new AppError(409, "Cannot reschedule a rejected or cancelled appointment", "INVALID_STATE");
      }

      const actorRole = isOwner ? "OWNER" : "SEEKER";
      if (appointment.status === "RESCHEDULE_PROPOSED" && appointment.proposedBy === actorRole) {
        throw new AppError(409, "Waiting for the other party to respond to your current proposal", "WAITING_FOR_RESPONSE");
      }

      const usedCount = isOwner ? appointment.ownerRescheduleCount : appointment.seekerRescheduleCount;
      if (usedCount >= MAX_RESCHEDULES_PER_PARTY) {
        throw new AppError(
          400,
          `You have reached the maximum number of time change proposals (${MAX_RESCHEDULES_PER_PARTY}). Please continue via messages.`,
          "RESCHEDULE_LIMIT_REACHED"
        );
      }

      const referenceDate =
        appointment.status === "RESCHEDULE_PROPOSED" && appointment.proposedDate
          ? appointment.proposedDate
          : appointment.date;
      if (proposedDate.getTime() === referenceDate.getTime()) {
        throw new AppError(400, "Please propose a different date and time", "SAME_DATE");
      }

      const conflict = await findApprovedConflict(tx, appointment.listingId, proposedDate, appointment.id);
      if (conflict) {
        throw new AppError(
          409,
          `The proposed time conflicts with an already approved viewing (${SLOT_DURATION_MINUTES}-minute window).`,
          "APPOINTMENT_CONFLICT"
        );
      }

      const next = await tx.appointment.update({
        where: { id: appointmentId },
        data: {
          proposedDate,
          proposedBy: actorRole,
          status: "RESCHEDULE_PROPOSED",
          ...(isOwner
            ? { ownerRescheduleCount: { increment: 1 } }
            : { seekerRescheduleCount: { increment: 1 } }),
          ...(note !== undefined ? { message: note } : {}),
        },
      });

      const targetReceiverId = isOwner ? appointment.seekerId : appointment.listing.ownerId;
      const chat = await tx.message.create({
        data: {
          senderId: userId,
          receiverId: targetReceiverId,
          listingId: appointment.listingId,
          content: buildAppointmentChatContent("RESCHEDULE", proposedDate, note),
        },
        include: MESSAGE_INCLUDE,
      });

      return { updated: next, chatMessage: chat, receiverId: targetReceiverId };
    });

    const io = req.app.get("io");
    if (io) {
      io.to("user_" + receiverId).emit("new_message", chatMessage);
    }

    notifyAppointmentByEmail({
      kind: "RESCHEDULE",
      receiverId,
      actorName: chatMessage.sender.name,
      listingTitle: chatMessage.listing?.title,
      date: proposedDate,
      note,
    });

    res.json({ ok: true, appointment: updated, chatMessage });
  })
);

// Counterparty accepts or declines a reschedule proposal
appointmentsRouter.patch(
  "/:id/reschedule/respond",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const appointmentId = parsePositiveInt(req.params.id);
    if (!appointmentId) throw new AppError(400, "Invalid appointment ID");

    const { action } = req.body ?? {};
    if (action !== "ACCEPT" && action !== "DECLINE") {
      throw new AppError(400, "Action must be ACCEPT or DECLINE");
    }

    const userId = getUser(req).id;

    const { updated, chatMessage, receiverId, respondedDate, emailKind } = await prisma.$transaction(async (tx) => {
      const appointment = await tx.appointment.findUnique({
        where: { id: appointmentId },
        include: { listing: { select: { ownerId: true } } },
      });

      if (!appointment) throw new AppError(404, "Appointment not found");

      const isOwner = appointment.listing.ownerId === userId;
      const isSeeker = appointment.seekerId === userId;
      if (!isOwner && !isSeeker) throw new AppError(404, "Appointment not found");

      if (appointment.status !== "RESCHEDULE_PROPOSED" || !appointment.proposedDate || !appointment.proposedBy) {
        throw new AppError(409, "There is no pending reschedule proposal for this appointment", "INVALID_STATE");
      }

      if (appointment.proposedBy === "OWNER" && !isSeeker) {
        throw new AppError(403, "Waiting for the requester to respond to your proposed time");
      }
      if (appointment.proposedBy === "SEEKER" && !isOwner) {
        throw new AppError(403, "Waiting for the property owner to respond to your proposed time");
      }

      const targetReceiverId = isOwner ? appointment.seekerId : appointment.listing.ownerId;
      const targetDate = appointment.proposedDate;

      if (action === "ACCEPT") {
        if (targetDate.getTime() <= Date.now()) {
          throw new AppError(400, "The proposed date has already passed", "DATE_PASSED");
        }

        const conflict = await findApprovedConflict(tx, appointment.listingId, targetDate, appointment.id);
        if (conflict) {
          throw new AppError(
            409,
            "The proposed time slot is no longer available due to a conflicting approved viewing.",
            "APPOINTMENT_CONFLICT"
          );
        }

        const next = await tx.appointment.update({
          where: { id: appointmentId },
          data: {
            date: targetDate,
            proposedDate: null,
            proposedBy: null,
            status: "APPROVED",
          },
        });

        const chat = await tx.message.create({
          data: {
            senderId: userId,
            receiverId: targetReceiverId,
            listingId: appointment.listingId,
            content: buildAppointmentChatContent("APPROVED", targetDate),
          },
          include: MESSAGE_INCLUDE,
        });

        return {
          updated: next,
          chatMessage: chat,
          receiverId: targetReceiverId,
          respondedDate: targetDate,
          emailKind: "APPROVED" as AppointmentEmailKind,
        };
      }

      const next = await tx.appointment.update({
        where: { id: appointmentId },
        data: {
          proposedDate: null,
          proposedBy: null,
          status: "REJECTED",
        },
      });

      const chat = await tx.message.create({
        data: {
          senderId: userId,
          receiverId: targetReceiverId,
          listingId: appointment.listingId,
          content: buildAppointmentChatContent("REJECTED", targetDate),
        },
        include: MESSAGE_INCLUDE,
      });

      return {
        updated: next,
        chatMessage: chat,
        receiverId: targetReceiverId,
        respondedDate: targetDate,
        emailKind: "REJECTED" as AppointmentEmailKind,
      };
    });

    const io = req.app.get("io");
    if (io) {
      io.to("user_" + receiverId).emit("new_message", chatMessage);
    }

    notifyAppointmentByEmail({
      kind: emailKind,
      receiverId,
      actorName: chatMessage.sender.name,
      listingTitle: chatMessage.listing?.title,
      date: respondedDate,
    });

    res.json({ ok: true, appointment: updated, chatMessage });
  })
);
