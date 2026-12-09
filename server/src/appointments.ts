import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { getUser, requireAuth } from "./auth";
import { AppError, asyncHandler, parsePositiveInt } from "./middleware/errorHandler";

export const appointmentsRouter = Router();

export const SLOT_DURATION_MINUTES = 60;
const SLOT_DURATION_MS = SLOT_DURATION_MINUTES * 60 * 1000;
const MIN_LEAD_MINUTES = 30;
const MAX_ADVANCE_DAYS = 90;
const MAX_MESSAGE_LENGTH = 500;
const MAX_RESCHEDULES_PER_PARTY = 2;

const ACTIVE_STATUSES = ["PENDING", "APPROVED", "RESCHEDULE_PROPOSED"] as const;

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

// User requests a viewing
appointmentsRouter.post(
  "/",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const listingId = parsePositiveInt(req.body?.listingId);
    if (!listingId) throw new AppError(400, "Valid listingId is required");

    const when = validateAppointmentDate(req.body?.date);
    const message = validateOptionalMessage(req.body?.message);
    const userId = getUser(req).id;

    const created = await prisma.$transaction(async (tx) => {
      const listing = await tx.listing.findUnique({
        where: { id: listingId },
        select: { id: true, ownerId: true },
      });
      if (!listing) throw new AppError(404, "Listing not found");
      if (listing.ownerId === userId) {
        throw new AppError(400, "Cannot request viewing for your own listing");
      }

      const conflict = await findApprovedConflict(tx, listingId, when);
      if (conflict) {
        throw new AppError(
          409,
          `This time slot conflicts with an existing approved viewing (${SLOT_DURATION_MINUTES}-minute window). Please choose another time.`,
          "APPOINTMENT_CONFLICT"
        );
      }

      // Prevent the same user from having multiple upcoming active requests on the same listing
      const now = new Date();
      const duplicate = await tx.appointment.findFirst({
        where: {
          listingId,
          seekerId: userId,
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

      return tx.appointment.create({
        data: {
          listingId,
          seekerId: userId,
          date: when,
          message,
          status: "PENDING",
        },
      });
    });

    res.status(201).json(created);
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

    const updated = await prisma.$transaction(async (tx) => {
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

      return tx.appointment.update({
        where: { id: appointmentId },
        data: { status, proposedDate: null, proposedBy: null },
      });
    });

    res.json({ ok: true, appointment: updated });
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

    const updated = await prisma.$transaction(async (tx) => {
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

      return tx.appointment.update({
        where: { id: appointmentId },
        data: { status: "CANCELLED", proposedDate: null, proposedBy: null },
      });
    });

    res.json({ ok: true, appointment: updated });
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

    const updated = await prisma.$transaction(async (tx) => {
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

      return tx.appointment.update({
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
    });

    res.json({ ok: true, appointment: updated });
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

    const updated = await prisma.$transaction(async (tx) => {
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

      if (action === "ACCEPT") {
        if (appointment.proposedDate.getTime() <= Date.now()) {
          throw new AppError(400, "The proposed date has already passed", "DATE_PASSED");
        }

        const conflict = await findApprovedConflict(tx, appointment.listingId, appointment.proposedDate, appointment.id);
        if (conflict) {
          throw new AppError(
            409,
            "The proposed time slot is no longer available due to a conflicting approved viewing.",
            "APPOINTMENT_CONFLICT"
          );
        }

        return tx.appointment.update({
          where: { id: appointmentId },
          data: {
            date: appointment.proposedDate,
            proposedDate: null,
            proposedBy: null,
            status: "APPROVED",
          },
        });
      }

      return tx.appointment.update({
        where: { id: appointmentId },
        data: {
          proposedDate: null,
          proposedBy: null,
          status: "REJECTED",
        },
      });
    });

    res.json({ ok: true, appointment: updated });
  })
);
