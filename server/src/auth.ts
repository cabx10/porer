import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "./db";
import { AppError, asyncHandler, parsePositiveInt } from "./middleware/errorHandler";
import { validateEmail, validateName, validatePassword, validateTurkishPhone } from "./validation";
import { OTP_CONFIG } from "./otpConfig";
import {
  assertCooldownElapsed,
  assertWithinRateLimit,
  cleanupExpiredPendingRegistrations,
  findUserByPhone,
  generateOtpCode,
  getClientIp,
  hashOtpCode,
  maskEmail,
  maskPhone,
  OtpChannel,
  recordRateLimitEvents,
  toTurkishPhoneE164,
  verifyOtpHash,
} from "./otp";
import { getEmailProvider } from "./providers/email";
import { getSmsProvider } from "./providers/sms";
import { isConfigAdminEmail } from "./adminEmails";
import { buildBannedErrorPayload, emitAdminEvent, getActiveBanForUser } from "./sanctions";

const SECRET = process.env.JWT_SECRET || "dev-secret";
export type AuthUser = { id: number; role?: string };
export type AdminAuthUser = { id: number; name: string; email: string };
export const getUser = (req: Request) => (req as any).user as AuthUser;
export const getAdmin = (req: Request) => (req as any).admin as AdminAuthUser;

type TokenPayload = {
  id?: unknown;
  scope?: unknown;
};

export function verifyToken(token: string): AuthUser {
  const p = jwt.verify(token, SECRET) as TokenPayload;
  if (!p || typeof p.id !== "number" || !Number.isInteger(p.id) || p.id <= 0) {
    throw new Error("Invalid token payload");
  }
  if (p.scope && p.scope !== "user") {
    throw new Error("Invalid token scope");
  }
  return { id: p.id };
}

export function verifyAdminToken(token: string): { id: number } {
  const p = jwt.verify(token, SECRET) as TokenPayload;
  if (!p || p.scope !== "admin" || typeof p.id !== "number" || !Number.isInteger(p.id) || p.id <= 0) {
    throw new Error("Invalid admin token");
  }
  return { id: p.id };
}

export function issueAdminToken(u: { id: number; name: string; email: string; phone?: string | null; role: string }) {
  return {
    token: jwt.sign({ id: u.id, scope: "admin" }, SECRET, { expiresIn: "7d" }),
    admin: {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone ?? null,
      role: u.role,
      isConfigAdmin: isConfigAdminEmail(u.email),
    },
  };
}

/**
 * Optionally resolves either a regular user token or an admin token from the Authorization header.
 * Never throws; returns null if missing, invalid, or banned.
 */
export async function tryGetOptionalAuth(req: Request): Promise<{ id: number; isAdmin: boolean } | null> {
  const header = req.headers.authorization;
  if (!header || !/^Bearer\s+/i.test(header)) return null;
  const raw = header.replace(/^Bearer\s+/i, "").trim();
  if (!raw) return null;

  try {
    const p = jwt.verify(raw, SECRET) as TokenPayload;
    if (!p || typeof p.id !== "number" || !Number.isInteger(p.id) || p.id <= 0) return null;
    if (p.scope === "ban_appeal") return null;

    const user = await prisma.user.findUnique({
      where: { id: p.id },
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
    if (!user) return null;
    if (getActiveBanForUser(user)) return null;

    const isAdmin = p.scope === "admin" && (user.role === "ADMIN" || isConfigAdminEmail(user.email));
    return { id: user.id, isAdmin };
  } catch {
    return null;
  }
}

export const requireAuth =
  () => async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header || !/^Bearer\s+/i.test(header)) return res.status(401).json({ error: "Unauthorized" });
    try {
      const p = verifyToken(header.replace(/^Bearer\s+/i, "").trim());
      const user = await prisma.user.findUnique({
        where: { id: p.id },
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
      });
      if (!user) {
        return res.status(401).json({ error: "Session no longer valid" });
      }
      const activeBan = getActiveBanForUser(user);
      if (activeBan) {
        return res.status(403).json(buildBannedErrorPayload(user, activeBan));
      }
      (req as any).user = { id: user.id, role: user.role };
      next();
    } catch {
      res.status(401).json({ error: "Invalid token" });
    }
  };

export const requireAdmin =
  () => async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header || !/^Bearer\s+/i.test(header)) return res.status(401).json({ error: "Admin unauthorized" });
    try {
      const p = verifyAdminToken(header.replace(/^Bearer\s+/i, "").trim());
      const user = await prisma.user.findUnique({
        where: { id: p.id },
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
      });
      if (!user) {
        return res.status(401).json({ error: "Admin session invalid" });
      }
      if (getActiveBanForUser(user)) {
        return res.status(403).json({ error: "Account is suspended", code: "ADMIN_BANNED" });
      }

      const configAdmin = isConfigAdminEmail(user.email);
      if (user.role !== "ADMIN" && configAdmin) {
        await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
      } else if (user.role !== "ADMIN") {
        return res.status(403).json({ error: "Admin privileges required", code: "ADMIN_REQUIRED" });
      }

      (req as any).admin = { id: user.id, name: user.name, email: user.email };
      next();
    } catch {
      res.status(401).json({ error: "Invalid admin token" });
    }
  };

export const authRouter = Router();

// Direct registration is disabled while Email + SMS OTP verification is active.
authRouter.post(
  "/register",
  asyncHandler(async (_req, _res) => {
    throw new AppError(
      400,
      "Registration requires email and SMS verification. Use /api/auth/register/start and /api/auth/register/verify.",
      "VERIFICATION_REQUIRED"
    );
  })
);

// Step 1: Validate registration fields, check uniqueness, create PendingRegistration, print Email + SMS OTP codes to server terminal.
authRouter.post(
  "/register/start",
  asyncHandler(async (req, res) => {
    const name = validateName(req.body?.name);
    const email = validateEmail(req.body?.email);
    const phone = validateTurkishPhone(req.body?.phone);
    const password = validatePassword(req.body?.password);
    const phoneE164 = toTurkishPhoneE164(phone);

    const existingEmail = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    });
    if (existingEmail) {
      throw new AppError(409, "Email already in use", "EMAIL_IN_USE");
    }

    const existingPhone = await findUserByPhone(prisma, phone);
    if (existingPhone) {
      throw new AppError(409, "Phone number already in use", "PHONE_IN_USE");
    }

    await cleanupExpiredPendingRegistrations();

    const ip = getClientIp(req);
    const rateKeys = [`ip:${ip}`, `email:${email}`, `phone:${phoneE164}`];
    await assertWithinRateLimit(rateKeys);
    await assertCooldownElapsed(email, "EMAIL");
    await assertCooldownElapsed(phoneE164, "SMS");

    const passwordHash = await bcrypt.hash(password, 10);
    const now = Date.now();
    const pendingExpiresAt = new Date(now + OTP_CONFIG.pendingTtlSeconds * 1000);
    const codeExpiresAt = new Date(now + OTP_CONFIG.codeTtlSeconds * 1000);

    await prisma.pendingRegistration.deleteMany({
      where: { OR: [{ email }, { phoneE164 }] },
    });

    const pending = await prisma.pendingRegistration.create({
      data: {
        name,
        email,
        phone,
        phoneE164,
        passwordHash,
        expiresAt: pendingExpiresAt,
      },
    });

    const emailCode = generateOtpCode();
    const smsCode = generateOtpCode();

    await prisma.verificationCode.createMany({
      data: [
        {
          pendingRegistrationId: pending.id,
          channel: "EMAIL",
          target: email,
          codeHash: hashOtpCode(pending.id, "EMAIL", emailCode),
          expiresAt: codeExpiresAt,
        },
        {
          pendingRegistrationId: pending.id,
          channel: "SMS",
          target: phoneE164,
          codeHash: hashOtpCode(pending.id, "SMS", smsCode),
          expiresAt: codeExpiresAt,
        },
      ],
    });

    const ttlMinutes = Math.round(OTP_CONFIG.codeTtlSeconds / 60);
    await Promise.all([
      getEmailProvider().sendOtp({ to: email, name, code: emailCode, ttlMinutes }),
      getSmsProvider().sendOtp({ toE164: phoneE164, toDisplay: phone, code: smsCode, ttlMinutes }),
    ]);

    await recordRateLimitEvents(rateKeys);

    res.status(200).json({
      verificationId: pending.id,
      emailMasked: maskEmail(email),
      phoneMasked: maskPhone(phone),
      expiresInSeconds: OTP_CONFIG.codeTtlSeconds,
      resendCooldownSeconds: OTP_CONFIG.resendCooldownSeconds,
    });
  })
);

// Step 1.5: Resend Email or SMS OTP for an active PendingRegistration (enforces 60s cooldown & rate limit)
authRouter.post(
  "/register/resend",
  asyncHandler(async (req, res) => {
    const verificationId = typeof req.body?.verificationId === "string" ? req.body.verificationId.trim() : "";
    const channelRaw = typeof req.body?.channel === "string" ? req.body.channel.trim().toUpperCase() : "";
    if (!verificationId || (channelRaw !== "EMAIL" && channelRaw !== "SMS")) {
      throw new AppError(400, "Valid verificationId and channel (EMAIL or SMS) are required");
    }
    const channel = channelRaw as OtpChannel;

    const pending = await prisma.pendingRegistration.findUnique({ where: { id: verificationId } });
    if (!pending || pending.expiresAt.getTime() <= Date.now()) {
      if (pending) {
        await prisma.pendingRegistration.delete({ where: { id: pending.id } }).catch(() => {});
      }
      throw new AppError(400, "Verification session has expired. Please start registration again.", "VERIFICATION_EXPIRED");
    }

    const target = channel === "EMAIL" ? pending.email : pending.phoneE164;
    const ip = getClientIp(req);
    const rateKeys = [`ip:${ip}`, `${channel.toLowerCase()}:${target}`];

    await assertWithinRateLimit(rateKeys);
    await assertCooldownElapsed(target, channel);

    const newCode = generateOtpCode();
    const now = new Date();
    const codeExpiresAt = new Date(now.getTime() + OTP_CONFIG.codeTtlSeconds * 1000);
    const ttlMinutes = Math.round(OTP_CONFIG.codeTtlSeconds / 60);

    await prisma.$transaction([
      prisma.verificationCode.updateMany({
        where: { pendingRegistrationId: pending.id, channel, consumedAt: null },
        data: { consumedAt: now },
      }),
      prisma.verificationCode.create({
        data: {
          pendingRegistrationId: pending.id,
          channel,
          target,
          codeHash: hashOtpCode(pending.id, channel, newCode),
          expiresAt: codeExpiresAt,
        },
      }),
    ]);

    if (channel === "EMAIL") {
      await getEmailProvider().sendOtp({
        to: pending.email,
        name: pending.name,
        code: newCode,
        ttlMinutes,
      });
    } else {
      await getSmsProvider().sendOtp({
        toE164: pending.phoneE164,
        toDisplay: pending.phone,
        code: newCode,
        ttlMinutes,
      });
    }

    await recordRateLimitEvents(rateKeys);

    return res.json({
      ok: true,
      channel,
      expiresInSeconds: OTP_CONFIG.codeTtlSeconds,
      resendCooldownSeconds: OTP_CONFIG.resendCooldownSeconds,
    });
  })
);

// Step 2: Verify both Email and SMS codes, then atomically create verified User and issue JWT.
authRouter.post(
  "/register/verify",
  asyncHandler(async (req, res) => {
    const verificationId = typeof req.body?.verificationId === "string" ? req.body.verificationId.trim() : "";
    const emailCode = typeof req.body?.emailCode === "string" ? req.body.emailCode.trim() : "";
    const smsCode = typeof req.body?.smsCode === "string" ? req.body.smsCode.trim() : "";

    if (!verificationId) {
      throw new AppError(400, "Verification session is missing", "VERIFICATION_EXPIRED");
    }
    if (!/^\d{6}$/.test(emailCode)) {
      throw new AppError(400, "Email verification code must be 6 digits", "INVALID_EMAIL_CODE");
    }
    if (!/^\d{6}$/.test(smsCode)) {
      throw new AppError(400, "SMS verification code must be 6 digits", "INVALID_SMS_CODE");
    }

    const pending = await prisma.pendingRegistration.findUnique({ where: { id: verificationId } });
    if (!pending || pending.expiresAt.getTime() <= Date.now()) {
      if (pending) {
        await prisma.pendingRegistration.delete({ where: { id: pending.id } }).catch(() => {});
      }
      throw new AppError(400, "Verification session has expired. Please start registration again.", "VERIFICATION_EXPIRED");
    }

    const [emailRecord, smsRecord] = await Promise.all([
      prisma.verificationCode.findFirst({
        where: { pendingRegistrationId: pending.id, channel: "EMAIL", consumedAt: null },
        orderBy: { createdAt: "desc" },
      }),
      prisma.verificationCode.findFirst({
        where: { pendingRegistrationId: pending.id, channel: "SMS", consumedAt: null },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const nowMs = Date.now();
    if (!emailRecord || emailRecord.expiresAt.getTime() <= nowMs) {
      throw new AppError(400, "Email verification code has expired. Please request a new code.", "EMAIL_CODE_EXPIRED");
    }
    if (emailRecord.attempts >= OTP_CONFIG.maxAttempts) {
      throw new AppError(429, "Too many failed email code attempts. Please request a new code.", "EMAIL_CODE_LOCKED");
    }
    if (!smsRecord || smsRecord.expiresAt.getTime() <= nowMs) {
      throw new AppError(400, "SMS verification code has expired. Please request a new code.", "SMS_CODE_EXPIRED");
    }
    if (smsRecord.attempts >= OTP_CONFIG.maxAttempts) {
      throw new AppError(429, "Too many failed SMS code attempts. Please request a new code.", "SMS_CODE_LOCKED");
    }

    const emailMatches = verifyOtpHash(pending.id, "EMAIL", emailCode, emailRecord.codeHash);
    const smsMatches = verifyOtpHash(pending.id, "SMS", smsCode, smsRecord.codeHash);

    if (!emailMatches || !smsMatches) {
      const updates = [];
      if (!emailMatches) {
        updates.push(
          prisma.verificationCode.update({
            where: { id: emailRecord.id },
            data: { attempts: { increment: 1 } },
          })
        );
      }
      if (!smsMatches) {
        updates.push(
          prisma.verificationCode.update({
            where: { id: smsRecord.id },
            data: { attempts: { increment: 1 } },
          })
        );
      }
      await Promise.all(updates);

      const emailRemaining = Math.max(0, OTP_CONFIG.maxAttempts - (emailRecord.attempts + (emailMatches ? 0 : 1)));
      const smsRemaining = Math.max(0, OTP_CONFIG.maxAttempts - (smsRecord.attempts + (smsMatches ? 0 : 1)));

      if (!emailMatches && !smsMatches) {
        throw new AppError(400, "Both email and SMS verification codes are incorrect", "INVALID_BOTH_CODES", {
          emailRemainingAttempts: emailRemaining,
          smsRemainingAttempts: smsRemaining,
        });
      }
      if (!emailMatches) {
        throw new AppError(400, "Email verification code is incorrect", "INVALID_EMAIL_CODE", {
          remainingAttempts: emailRemaining,
        });
      }
      throw new AppError(400, "SMS verification code is incorrect", "INVALID_SMS_CODE", {
        remainingAttempts: smsRemaining,
      });
    }

    const verifiedAt = new Date();
    const assignedRole = isConfigAdminEmail(pending.email) ? "ADMIN" : "USER";

    const user = await prisma.$transaction(async (tx) => {
      const dupEmail = await tx.user.findFirst({
        where: { email: { equals: pending.email, mode: "insensitive" } },
        select: { id: true },
      });
      if (dupEmail) throw new AppError(409, "Email already in use", "EMAIL_IN_USE");

      const dupPhone = await findUserByPhone(tx, pending.phone);
      if (dupPhone) throw new AppError(409, "Phone number already in use", "PHONE_IN_USE");

      await tx.verificationCode.updateMany({
        where: { id: { in: [emailRecord.id, smsRecord.id] } },
        data: { consumedAt: verifiedAt },
      });

      const created = await tx.user.create({
        data: {
          name: pending.name,
          email: pending.email,
          phone: pending.phone,
          phoneNormalized: pending.phoneE164,
          password: pending.passwordHash,
          emailVerifiedAt: verifiedAt,
          phoneVerifiedAt: verifiedAt,
          role: assignedRole,
        },
      });

      await tx.pendingRegistration.delete({ where: { id: pending.id } });
      return created;
    });

    emitAdminEvent(req.app.get("io"), {
      type: "user_created",
      scope: "users",
      entityId: user.id,
      actorName: user.name,
    });

    res.status(201).json(issue(user));
  })
);

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const rawEmail = typeof req.body?.email === "string" ? req.body.email.trim() : "";
    const rawPassword = typeof req.body?.password === "string" ? req.body.password : "";
    if (!rawEmail || !rawPassword) {
      throw new AppError(401, "Wrong email or password", "INVALID_CREDENTIALS");
    }

    let user = await prisma.user.findFirst({
      where: { email: { equals: rawEmail, mode: "insensitive" } },
    });
    if (!user || !(await bcrypt.compare(rawPassword, user.password))) {
      throw new AppError(401, "Wrong email or password", "INVALID_CREDENTIALS");
    }

    // Block login if user has an active ban and return full ban details + appeal token.
    const activeBan = getActiveBanForUser(user);
    if (activeBan) {
      return res.status(403).json(buildBannedErrorPayload(user, activeBan));
    }

    // Sync config admin role if email is listed in server/src/adminEmails.ts
    if (user.role !== "ADMIN" && isConfigAdminEmail(user.email)) {
      user = await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
    }

    res.json(issue(user));
  })
);

// Forgot password, step 1: email a reset code.
// Always answers the same way so the response does not reveal whether the email is registered.
authRouter.post(
  "/password/forgot",
  asyncHandler(async (req, res) => {
    const email = validateEmail(req.body?.email);
    const rateKeys = [`ip:${getClientIp(req)}`, `reset:${email}`];
    await assertWithinRateLimit(rateKeys);

    const user = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true, name: true, email: true },
    });

    let resetId: string = crypto.randomUUID();

    if (user) {
      const latest = await prisma.passwordReset.findFirst({
        where: { userId: user.id, consumedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
      });
      const inCooldown =
        latest && Date.now() - latest.createdAt.getTime() < OTP_CONFIG.resendCooldownSeconds * 1000;

      if (latest && inCooldown) {
        resetId = latest.id;
      } else {
        await prisma.passwordReset.updateMany({
          where: { userId: user.id, consumedAt: null },
          data: { consumedAt: new Date() },
        });

        const code = generateOtpCode();
        await prisma.passwordReset.create({
          data: {
            id: resetId,
            userId: user.id,
            codeHash: hashOtpCode(resetId, "EMAIL", code),
            expiresAt: new Date(Date.now() + OTP_CONFIG.codeTtlSeconds * 1000),
          },
        });

        await getEmailProvider().sendOtp({
          to: user.email,
          name: user.name,
          code,
          ttlMinutes: Math.round(OTP_CONFIG.codeTtlSeconds / 60),
        });
      }
    }

    await recordRateLimitEvents(rateKeys);
    res.json({
      resetId,
      emailMasked: maskEmail(email),
      expiresInSeconds: OTP_CONFIG.codeTtlSeconds,
      resendCooldownSeconds: OTP_CONFIG.resendCooldownSeconds,
    });
  })
);

// Forgot password, step 2: check the code and set the new password.
authRouter.post(
  "/password/reset",
  asyncHandler(async (req, res) => {
    const resetId = typeof req.body?.resetId === "string" ? req.body.resetId.trim() : "";
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    if (!/^\d{6}$/.test(code)) {
      throw new AppError(400, "Verification code must be 6 digits", "INVALID_CODE");
    }
    const newPassword = validatePassword(req.body?.newPassword);

    const reset = resetId ? await prisma.passwordReset.findUnique({ where: { id: resetId } }) : null;
    if (!reset || reset.consumedAt || reset.expiresAt.getTime() <= Date.now()) {
      throw new AppError(400, "The code has expired. Please request a new one.", "CODE_EXPIRED");
    }
    if (reset.attempts >= OTP_CONFIG.maxAttempts) {
      throw new AppError(429, "Too many wrong attempts. Please request a new code.", "CODE_LOCKED");
    }

    if (!verifyOtpHash(reset.id, "EMAIL", code, reset.codeHash)) {
      await prisma.passwordReset.update({
        where: { id: reset.id },
        data: { attempts: { increment: 1 } },
      });
      throw new AppError(400, "The verification code is incorrect", "INVALID_CODE", {
        remainingAttempts: Math.max(0, OTP_CONFIG.maxAttempts - reset.attempts - 1),
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const consumed = await prisma.$transaction(async (tx) => {
      const r = await tx.passwordReset.updateMany({
        where: { id: reset.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (r.count === 0) return false;
      await tx.user.update({ where: { id: reset.userId }, data: { password: passwordHash } });
      return true;
    });
    if (!consumed) {
      throw new AppError(400, "The code has expired. Please request a new one.", "CODE_EXPIRED");
    }

    res.json({ ok: true });
  })
);

// Signed-in user changes their password.
authRouter.put(
  "/password",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    const newPassword = validatePassword(req.body?.newPassword);

    const user = await prisma.user.findUnique({ where: { id: getUser(req).id } });
    if (!user || !(await bcrypt.compare(currentPassword, user.password))) {
      throw new AppError(400, "Current password is incorrect", "WRONG_PASSWORD");
    }
    if (await bcrypt.compare(newPassword, user.password)) {
      throw new AppError(400, "New password must be different from the current one", "SAME_PASSWORD");
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { password: await bcrypt.hash(newPassword, 10) },
    });
    res.json({ ok: true });
  })
);

authRouter.put(
  "/profile",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const name = validateName(req.body?.name);
    const phone = validateTurkishPhone(req.body?.phone);
    const phoneNormalized = toTurkishPhoneE164(phone);
    const userId = getUser(req).id;

    const existingPhone = await findUserByPhone(prisma, phone, userId);
    if (existingPhone) {
      throw new AppError(409, "Phone number already in use", "PHONE_IN_USE");
    }

    const user = await prisma.user.update({
      where: { id: userId },
      data: { name, phone, phoneNormalized },
    });

    res.json({ user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role } });
  })
);

// Signed-in user's unacknowledged warnings (shown as popup modal)
authRouter.get(
  "/warnings/unacknowledged",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const warnings = await prisma.userSanction.findMany({
      where: {
        userId: getUser(req).id,
        type: "WARNING",
        acknowledgedAt: null,
        revokedAt: null,
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        reason: true,
        sourceType: true,
        sourceId: true,
        createdAt: true,
      },
    });
    res.json(warnings);
  })
);

// All warnings for the signed-in user
authRouter.get(
  "/warnings",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const warnings = await prisma.userSanction.findMany({
      where: {
        userId: getUser(req).id,
        type: "WARNING",
        revokedAt: null,
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        reason: true,
        sourceType: true,
        sourceId: true,
        acknowledgedAt: true,
        createdAt: true,
      },
    });
    res.json(warnings);
  })
);

// Acknowledge a warning
authRouter.post(
  "/warnings/:id/acknowledge",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const warningId = parsePositiveInt(req.params.id);
    if (!warningId) throw new AppError(400, "Invalid warning ID");

    const updated = await prisma.userSanction.updateMany({
      where: {
        id: warningId,
        userId: getUser(req).id,
        type: "WARNING",
        acknowledgedAt: null,
      },
      data: { acknowledgedAt: new Date() },
    });

    res.json({ ok: true, updated: updated.count });
  })
);

const issue = (u: { id: number; name: string; email: string; phone?: string | null; role?: string }) => ({
  token: jwt.sign({ id: u.id, scope: "user" }, SECRET, { expiresIn: "7d" }),
  user: { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role ?? "USER" },
});
