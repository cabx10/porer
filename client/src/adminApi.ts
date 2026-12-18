import { ApiError } from "./api";
import { translate } from "./i18n";

export const ADMIN_TOKEN_KEY = "admin_token";
export const ADMIN_USER_KEY = "admin_user";

/**
 * Isolated API client for /api/admin endpoints.
 * Uses separate localStorage keys so an admin can stay logged into the admin panel
 * in one tab while using the main site as a normal user in another tab.
 */
export async function adminApi<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = localStorage.getItem(ADMIN_TOKEN_KEY);
  const res = await fetch(`/api/admin${path}`, {
    method: opts.method ?? "GET",
    headers: {
      ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    // empty or non-JSON
  }

  if (res.status === 401 && token) {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_USER_KEY);
    window.dispatchEvent(new Event("admin:expired"));
  }

  if (!res.ok) {
    throw new ApiError(data?.error || res.statusText || translate("common.requestFailed"), res.status, data?.code, data ?? undefined);
  }
  return data as T;
}
