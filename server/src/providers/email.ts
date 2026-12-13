import nodemailer, { Transporter } from "nodemailer";

export interface EmailOtpPayload {
  to: string;
  name: string;
  code: string;
  ttlMinutes: number;
}

export interface NewMessageEmailPayload {
  to: string;
  recipientName: string;
  senderName: string;
  listingTitle?: string | null;
  messagePreview: string;
}

export type AppointmentEmailKind =
  | "REQUEST"
  | "OWNER_PROPOSAL"
  | "RESCHEDULE"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED";

export interface AppointmentEmailPayload {
  to: string;
  recipientName: string;
  actorName: string;
  listingTitle: string;
  kind: AppointmentEmailKind;
  date: Date;
  note?: string;
}

export interface EmailProvider {
  sendOtp(payload: EmailOtpPayload): Promise<void>;
  sendNewMessageNotification(payload: NewMessageEmailPayload): Promise<void>;
  sendAppointmentNotification(payload: AppointmentEmailPayload): Promise<void>;
}

const CLIENT_URL = (process.env.CLIENT_URL || "http://localhost:5173").replace(/\/+$/, "");

const trDateFormatter = new Intl.DateTimeFormat("tr-TR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Istanbul",
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wrapHtmlLayout(params: {
  badgeText: string;
  badgeBg: string;
  badgeColor: string;
  title: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaHref?: string;
}): string {
  const ctaHtml =
    params.ctaLabel && params.ctaHref
      ? `<div style="margin-top:24px;">
           <a href="${escapeHtml(params.ctaHref)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:10px;">
             ${escapeHtml(params.ctaLabel)}
           </a>
         </div>`
      : "";

  return `<!DOCTYPE html>
<html lang="tr">
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="width:100%;background:#ffffff;">
    <div style="background:#1e3a8a;padding:20px 32px;border-bottom:3px solid #2563eb;">
      <div style="font-size:18px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;">Mavi Site</div>
      <div style="font-size:12px;color:#bfdbfe;margin-top:2px;">Adana Kiralık Konut &amp; İşyeri Platformu</div>
    </div>
    <div style="padding:28px 32px;">
      <span style="display:inline-block;background:${params.badgeBg};color:${params.badgeColor};font-size:12px;font-weight:600;padding:4px 12px;border-radius:999px;">
        ${escapeHtml(params.badgeText)}
      </span>
      <h1 style="margin:14px 0 14px;font-size:20px;line-height:1.35;color:#0f172a;">
        ${escapeHtml(params.title)}
      </h1>
      <div style="font-size:14px;line-height:1.65;color:#334155;">
        ${params.bodyHtml}
      </div>
      ${ctaHtml}
    </div>
    <div style="padding:16px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
      Bu e-posta Mavi Site tarafından otomatik olarak gönderilmiştir.
    </div>
  </div>
</body>
</html>`;
}

function buildOtpMessage(payload: EmailOtpPayload) {
  const subject = `Mavi Site — Doğrulama Kodunuz: ${payload.code}`;
  const text = [
    `Merhaba ${payload.name},`,
    "",
    `Doğrulama kodunuz: ${payload.code}`,
    `Bu kod ${payload.ttlMinutes} dakika boyunca geçerlidir. Güvenliğiniz için kodu kimseyle paylaşmayın.`,
    "",
    "— Mavi Site",
  ].join("\n");

  const html = wrapHtmlLayout({
    badgeText: "Güvenlik Doğrulaması",
    badgeBg: "#dbeafe",
    badgeColor: "#1d4ed8",
    title: "6 Haneli Doğrulama Kodunuz",
    bodyHtml: `
      <p style="margin:0 0 14px;">Merhaba <strong>${escapeHtml(payload.name)}</strong>,</p>
      <p style="margin:0 0 16px;">İşleminizi tamamlamak için aşağıdaki doğrulama kodunu kullanabilirsiniz:</p>
      <div style="margin:18px 0;padding:16px;background:#f8fafc;border:1px dashed #93c5fd;border-radius:12px;text-align:center;">
        <span style="font-family:Consolas,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:#1e3a8a;">
          ${escapeHtml(payload.code)}
        </span>
      </div>
      <p style="margin:0;font-size:13px;color:#64748b;">
        Bu kod <strong>${payload.ttlMinutes} dakika</strong> boyunca geçerlidir. Eğer bu işlemi siz başlatmadıysanız bu e-postayı dikkate almayabilirsiniz.
      </p>
    `,
  });

  return { subject, text, html };
}

function buildNewMessageEmail(payload: NewMessageEmailPayload) {
  const preview =
    payload.messagePreview.length > 300
      ? payload.messagePreview.slice(0, 297) + "..."
      : payload.messagePreview;
  const contextLabel = payload.listingTitle ? ` (${payload.listingTitle})` : "";
  const subject = `Yeni Mesaj: ${payload.senderName}${contextLabel}`;
  const text = [
    `Merhaba ${payload.recipientName},`,
    "",
    `${payload.senderName} size yeni bir mesaj gönderdi${payload.listingTitle ? ` — İlan: ${payload.listingTitle}` : ""}:`,
    "",
    `"${preview}"`,
    "",
    `Yanıtlamak için: ${CLIENT_URL}/messages`,
  ].join("\n");

  const listingBlock = payload.listingTitle
    ? `<p style="margin:0 0 12px;font-size:13px;color:#475569;"><strong>İlgili İlan:</strong> ${escapeHtml(payload.listingTitle)}</p>`
    : "";

  const html = wrapHtmlLayout({
    badgeText: "Yeni Mesaj",
    badgeBg: "#dbeafe",
    badgeColor: "#1d4ed8",
    title: `${payload.senderName} size mesaj gönderdi`,
    bodyHtml: `
      <p style="margin:0 0 12px;">Merhaba <strong>${escapeHtml(payload.recipientName)}</strong>,</p>
      ${listingBlock}
      <div style="margin:14px 0;padding:14px 16px;background:#f8fafc;border-left:4px solid #1d4ed8;border-radius:8px;color:#0f172a;white-space:pre-wrap;">${escapeHtml(preview)}</div>
      <p style="margin:0;font-size:13px;color:#64748b;">Mesajı görüntülemek ve yanıtlamak için aşağıdaki bağlantıya tıklayın.</p>
    `,
    ctaLabel: "Mesajlara Git",
    ctaHref: `${CLIENT_URL}/messages`,
  });

  return { subject, text, html };
}

const APPOINTMENT_META: Record<
  AppointmentEmailKind,
  { badge: string; bg: string; color: string; subjectPrefix: string; title: (actor: string) => string }
> = {
  REQUEST: {
    badge: "Yeni Randevu Talebi",
    bg: "#fef3c7",
    color: "#92400e",
    subjectPrefix: "Yeni Randevu Talebi",
    title: (actor) => `${actor} görüntüleme randevusu istedi`,
  },
  OWNER_PROPOSAL: {
    badge: "Randevu Önerisi",
    bg: "#dbeafe",
    color: "#1d4ed8",
    subjectPrefix: "Yeni Randevu Önerisi",
    title: (actor) => `${actor} size bir randevu saati önerdi`,
  },
  RESCHEDULE: {
    badge: "Yeni Saat Önerisi",
    bg: "#e0e7ff",
    color: "#3730a3",
    subjectPrefix: "Randevu Saat Değişikliği Önerisi",
    title: (actor) => `${actor} alternatif tarih ve saat önerdi`,
  },
  APPROVED: {
    badge: "Randevu Onaylandı",
    bg: "#d1fae5",
    color: "#065f46",
    subjectPrefix: "Randevunuz Onaylandı",
    title: (actor) => `${actor} randevuyu onayladı`,
  },
  REJECTED: {
    badge: "Randevu Reddedildi",
    bg: "#fee2e2",
    color: "#991b1b",
    subjectPrefix: "Randevu Reddedildi",
    title: (actor) => `${actor} randevu talebini reddetti`,
  },
  CANCELLED: {
    badge: "Randevu İptal Edildi",
    bg: "#f1f5f9",
    color: "#475569",
    subjectPrefix: "Randevu İptal Edildi",
    title: (actor) => `${actor} randevuyu iptal etti`,
  },
};

function buildAppointmentEmail(payload: AppointmentEmailPayload) {
  const meta = APPOINTMENT_META[payload.kind];
  const when = trDateFormatter.format(payload.date);
  const subject = `${meta.subjectPrefix} — ${payload.listingTitle}`;
  const textLines = [
    `Merhaba ${payload.recipientName},`,
    "",
    meta.title(payload.actorName),
    `İlan: ${payload.listingTitle}`,
    `Tarih / Saat: ${when}`,
  ];
  if (payload.note) {
    textLines.push(`Not: ${payload.note}`);
  }
  textLines.push("", `Detaylar için paneliniz: ${CLIENT_URL}/dashboard`);

  const noteHtml = payload.note
    ? `<p style="margin:10px 0 0;padding-top:10px;border-top:1px solid #e2e8f0;font-size:13px;color:#334155;"><strong>Not:</strong> ${escapeHtml(payload.note)}</p>`
    : "";

  const html = wrapHtmlLayout({
    badgeText: meta.badge,
    badgeBg: meta.bg,
    badgeColor: meta.color,
    title: meta.title(payload.actorName),
    bodyHtml: `
      <p style="margin:0 0 12px;">Merhaba <strong>${escapeHtml(payload.recipientName)}</strong>,</p>
      <div style="margin:14px 0;padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
        <p style="margin:0 0 6px;font-size:13px;color:#475569;"><strong>İlan:</strong> ${escapeHtml(payload.listingTitle)}</p>
        <p style="margin:0;font-size:14px;color:#0f172a;"><strong>Tarih / Saat:</strong> ${escapeHtml(when)}</p>
        ${noteHtml}
      </div>
      <p style="margin:0;font-size:13px;color:#64748b;">Randevu durumunu görüntülemek veya işlem yapmak için panelinizi açabilirsiniz.</p>
    `,
    ctaLabel: "Panelime Git",
    ctaHref: `${CLIENT_URL}/dashboard`,
  });

  return { subject, text: textLines.join("\n"), html };
}

class TerminalEmailProvider implements EmailProvider {
  async sendOtp(payload: EmailOtpPayload): Promise<void> {
    console.log("==================================================");
    console.log(`[OTP][EMAIL] To: ${payload.to} | Code: ${payload.code} (${payload.ttlMinutes} dk)`);
    console.log("==================================================");
  }

  async sendNewMessageNotification(payload: NewMessageEmailPayload): Promise<void> {
    console.log(
      `[EMAIL][MESSAGE] To: ${payload.to} | From: ${payload.senderName} | Listing: ${payload.listingTitle || "Genel"}`
    );
  }

  async sendAppointmentNotification(payload: AppointmentEmailPayload): Promise<void> {
    const when = trDateFormatter.format(payload.date);
    console.log(
      `[EMAIL][APPOINTMENT:${payload.kind}] To: ${payload.to} | Actor: ${payload.actorName} | Listing: ${payload.listingTitle} | Date: ${when}`
    );
  }
}

class SmtpEmailProvider implements EmailProvider {
  private readonly transporter: Transporter;
  private readonly from: string;
  private readonly fallback = new TerminalEmailProvider();

  constructor(host: string, port: number) {
    const secure = process.env.SMTP_SECURE === "true" || port === 465;
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASS?.trim();
    this.from = process.env.SMTP_FROM?.trim() || "Mavi Site <noreply@mavisite.local>";

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
      ...(user && pass ? { auth: { user, pass } } : {}),
    });
  }

  private async deliver(to: string, content: { subject: string; text: string; html: string }): Promise<boolean> {
    try {
      await this.transporter.sendMail({
        from: this.from,
        to,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });
      return true;
    } catch (err) {
      console.error("[EMAIL][SMTP] Delivery failed:", err);
      return false;
    }
  }

  async sendOtp(payload: EmailOtpPayload): Promise<void> {
    // Always keep dev console output alongside SMTP so OTP codes stay visible in server logs too
    await this.fallback.sendOtp(payload);
    await this.deliver(payload.to, buildOtpMessage(payload));
  }

  async sendNewMessageNotification(payload: NewMessageEmailPayload): Promise<void> {
    const ok = await this.deliver(payload.to, buildNewMessageEmail(payload));
    if (!ok) await this.fallback.sendNewMessageNotification(payload);
  }

  async sendAppointmentNotification(payload: AppointmentEmailPayload): Promise<void> {
    const ok = await this.deliver(payload.to, buildAppointmentEmail(payload));
    if (!ok) await this.fallback.sendAppointmentNotification(payload);
  }
}

function createEmailProvider(): EmailProvider {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT) || 1025;
  if (host) {
    console.log(`[EMAIL] SMTP provider enabled (${host}:${port})`);
    return new SmtpEmailProvider(host, port);
  }
  return new TerminalEmailProvider();
}

const provider: EmailProvider = createEmailProvider();

export function getEmailProvider(): EmailProvider {
  return provider;
}
