import { ApiError } from "../api";
import { TFunction } from "../i18n";

export const MAX_RESCHEDULES_PER_PARTY = 2;

/** Local "yyyy-MM-ddTHH:mm" (at least 30 min ahead) for <input type="datetime-local" min>. */
export const localMinDateTime = () => {
  const d = new Date(Date.now() + 30 * 60 * 1000);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

const APPOINTMENT_ERROR_KEYS: Record<string, string> = {
  INVALID_DATE: "viewing.err.invalidDate",
  DATE_TOO_SOON: "viewing.err.tooSoon",
  DATE_TOO_FAR: "viewing.err.tooFar",
  APPOINTMENT_CONFLICT: "viewing.err.conflict",
  DUPLICATE_REQUEST: "viewing.err.duplicate",
  SAME_DATE: "viewing.err.sameDate",
  DATE_PASSED: "viewing.err.passed",
  MESSAGE_TOO_LONG: "viewing.err.messageTooLong",
  RESCHEDULE_LIMIT_REACHED: "viewing.err.rescheduleLimit",
  WAITING_FOR_RESPONSE: "viewing.err.waitingResponse",
};

export interface AppointmentErr {
  code?: string;
  message: string;
}

export function toAppointmentErr(err: unknown): AppointmentErr {
  if (err instanceof ApiError) return { code: err.code, message: err.message };
  return { message: (err as Error).message };
}

export function resolveAppointmentError(err: AppointmentErr | null, t: TFunction): string | undefined {
  if (!err) return undefined;
  if (err.code && APPOINTMENT_ERROR_KEYS[err.code]) {
    return t(APPOINTMENT_ERROR_KEYS[err.code]);
  }
  const msg = err.message.toLowerCase();
  if (msg.includes("at least") && msg.includes("minutes in advance")) return t("viewing.err.tooSoon");
  if (msg.includes("at most") && msg.includes("days in advance")) return t("viewing.err.tooFar");
  if (msg.includes("conflicts with")) return t("viewing.err.conflict");
  if (msg.includes("already have an active viewing")) return t("viewing.err.duplicate");
  if (msg.includes("different date and time")) return t("viewing.err.sameDate");
  if (msg.includes("already passed")) return t("viewing.err.passed");
  if (msg.includes("invalid appointment date") || msg.includes("valid appointment date")) return t("viewing.err.invalidDate");
  if (msg.includes("cannot exceed")) return t("viewing.err.messageTooLong");
  if (msg.includes("maximum number of time change")) return t("viewing.err.rescheduleLimit");
  if (msg.includes("waiting for the other party")) return t("viewing.err.waitingResponse");
  return err.message;
}

export function getAppointmentError(err: unknown, t: TFunction): string {
  return resolveAppointmentError(toAppointmentErr(err), t) ?? (err as Error).message;
}
