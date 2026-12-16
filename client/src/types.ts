export interface User {
  id: number;
  name: string;
  email?: string;
  phone?: string | null;
  role?: "USER" | "ADMIN" | string;
}

export interface AdminAccount {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  role: string;
  isConfigAdmin?: boolean;
  createdAt?: string;
}

export type ListingType = "HOME" | "OFFICE";
export type ListingModerationStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface Listing {
  id: number;
  title: string;
  description: string;
  type: ListingType;
  price: number;
  area: number;
  rooms: number;
  city: string;
  district?: string | null;
  neighborhood?: string | null;
  address: string;
  lat: number;
  lng: number;
  ownerId: number;
  photos: string[];
  status?: ListingModerationStatus;
  rejectionReason?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  owner?: { id: number; name: string; phone?: string | null };
}

export interface ListingPage {
  items: Listing[];
  total: number;
  page: number;
  pages: number;
}

export type AppointmentStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "RESCHEDULE_PROPOSED";

export interface Appointment {
  id: number;
  date: string;
  proposedDate?: string | null;
  proposedBy?: "OWNER" | "SEEKER" | null;
  ownerRescheduleCount?: number;
  seekerRescheduleCount?: number;
  message?: string | null;
  status: AppointmentStatus;
  createdAt?: string;
  listing: { id: number; title: string; address?: string; city?: string; price?: number; ownerId?: number; owner?: { id: number; name: string } };
  seeker?: { id?: number; name: string; email: string };
}

export interface Message {
  id: number;
  content: string;
  createdAt: string;
  senderId: number;
  receiverId: number;
  listingId?: number | null;
  sender?: { id: number; name: string };
  listing?: { title: string } | null;
}

export interface Conversation {
  listingId: number;
  listingTitle: string;
  listingPhoto?: string;
  otherUser: { id: number; name: string; isBanned?: boolean };
  lastMessage: string;
  date: string;
}

export interface ConversationMessagesResponse {
  messages: Message[];
  otherUserBanned: boolean;
}

export interface ActiveBanInfo {
  sanctionId: number | null;
  isPermanent: boolean;
  bannedUntil: string | null;
  reason: string;
  remainingMs: number | null;
  userName?: string;
  userEmail?: string;
}

export interface BanModalPayload {
  ban: ActiveBanInfo;
  appealToken?: string;
}

export interface UserWarning {
  id: number;
  reason: string;
  sourceType: string;
  sourceId?: number | null;
  acknowledgedAt?: string | null;
  createdAt: string;
}

export type TicketCategory = "LISTING" | "ACCOUNT" | "BAN_APPEAL" | "REPORT" | "TECHNICAL" | "OTHER";
export type TicketStatus = "OPEN" | "IN_PROGRESS" | "ANSWERED" | "CLOSED";

export interface SupportMessageItem {
  id: number;
  ticketId: number;
  senderId: number;
  isAdminReply: boolean;
  content: string;
  createdAt: string;
  sender?: { id: number; name: string; email?: string };
}

export interface SupportTicketSummary {
  id: number;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  relatedSanctionId?: number | null;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
  lastMessage?: { content: string; isAdminReply: boolean; createdAt: string } | null;
  messages?: SupportMessageItem[];
  user?: { id: number; name: string; email: string; phone?: string | null; activeBan?: ActiveBanInfo | null };
}

export type ReportStatus = "OPEN" | "REVIEWING" | "RESOLVED" | "DISMISSED";

export interface AdminReportItem {
  id: number;
  targetType: "LISTING" | "MESSAGE";
  reason: string;
  details?: string | null;
  messageSnapshot?: string | null;
  status: ReportStatus;
  resolutionNote?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  listingId?: number | null;
  messageId?: number | null;
  reporter: { id: number; name: string; email: string };
  targetUser: { id: number; name: string; email: string; role: string; activeBan: ActiveBanInfo | null };
  listing?: { id: number; title: string; status: ListingModerationStatus; photos: string[] } | null;
  reviewedBy?: { id: number; name: string } | null;
}

export interface AdminAuditLogItem {
  id: number;
  action: string;
  targetType: string;
  targetId?: number | null;
  summary: string;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  admin: { id: number; name: string; email: string };
}
