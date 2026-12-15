# Adana Ev & İşyeri Kiralama Platformu

Modern full-stack real-estate web application built for the Adana region, supporting both residential and commercial listings with bilingual UI (Turkish / English), interactive Google Maps exploration, direct chat/appointment scheduling between landlords and tenants, and a full Admin Moderation & Support Panel.

## Architecture

- **Client (`/client`)**: React 18, Vite, TypeScript, Tailwind CSS, Lucide icons, `@react-google-maps/api`, Socket.io-client.
- **Server (`/server`)**: Express, TypeScript, Prisma ORM, PostgreSQL, Socket.io, Multer, Nodemailer, bcryptjs, jsonwebtoken.
- **Database**: PostgreSQL 16 Alpine containerized with persistent volume.
- **Email (Dev/Demo)**: Mailpit (`axllent/mailpit`) local SMTP catch-all inbox on port `8025` (switchable to any production SMTP via `.env`).

```
porer/
├── client/              # React + Vite frontend
│   ├── src/
│   │   ├── components/  # MapView, PhotoGallery, ChatBox, SanctionModals, ReportModal
│   │   ├── pages/       # Home, Search, ListingDetail, Dashboard, Support, Auth
│   │   ├── pages/admin/ # Isolated Admin Panel (Login, Overview, Listings, Users, Reports, Tickets, Admins, AuditLogs)
│   │   ├── adminApi.ts  # Separate admin_token API client
│   │   ├── adminAuth.tsx
│   │   └── i18n.tsx     # Full Turkish / English dictionary
├── server/              # Express backend
│   ├── src/
│   │   ├── admin.ts     # Admin panel APIs (moderation, bans, tickets, reports, audit logs, admin roles)
│   │   ├── adminEmails.ts.example # Template for local gitignored adminEmails.ts
│   │   ├── auth.ts      # Register, login, JWT middleware, warning endpoints
│   │   ├── sanctions.ts # Active ban helpers, appeal JWTs, audit logging
│   │   ├── listings.ts  # Filtered/paginated listings CRUD + moderation status
│   │   ├── support.ts   # User support tickets + banned user appeal endpoints
│   │   ├── reports.ts   # Listing & message reporting
│   │   ├── appointments.ts
│   │   └── messages.ts
│   └── prisma/
│       ├── schema.prisma
│       └── seed.ts      # Sample accounts and listings
└── docker-compose.yml   # Orchestrates db + api + client
```

## Quick start with Docker (recommended)

### 1. First-time setup (only once)
```bash
cp .env.example .env                    # creates .env template (only once!)
cp server/src/adminEmails.ts.example server/src/adminEmails.ts # local admin email config (gitignored)
# Open .env and set your GOOGLE_MAPS_KEY
docker compose up --build               # builds images and starts services
docker compose exec api npx prisma db seed # populates sample listings and accounts
```

### 2. Normal / Daily run
```bash
docker compose up                       # starts PostgreSQL, Express API, Vite
```
*(If you make changes to packages or Dockerfiles, use `docker compose up --build`)*

To stop the containers:
```bash
docker compose down
```

Access the app at: **http://localhost:5173**
Email inbox (Mailpit — OTP, password reset, chat & appointment notifications): **http://localhost:8025**

## Admin Panel & Moderation

- **Admin Login URL**: **http://localhost:5173/admin/login**
- **Isolated Dual Session**: Admin authentication uses its own `localStorage` keys (`admin_token` / `admin_user`) and JWT scope (`admin`). You can browse the main site as a normal user in one tab and operate the admin panel in another tab simultaneously without session conflicts.
- **Granting Admin Access via Code (`server/src/adminEmails.ts`)**:
  - Copy `server/src/adminEmails.ts.example` to `server/src/adminEmails.ts` (this file is gitignored so admin emails stay private).
  - Add any email address to `CONFIG_ADMIN_EMAILS` and save the file. `tsx watch` automatically restarts the API server and promotes matching accounts to `ADMIN` (and assigns `ADMIN` immediately if they register later).
- **Granting/Revoking Admin Access via Panel**:
  - Navigate to `/admin/admins` to view all admins (code-file vs panel-granted), grant admin role by email, or revoke panel-granted admins.
- **Core Admin Features**:
  - **Listing Moderation (`/admin/listings`)**: New and edited listings enter `PENDING` status and only become public after admin approval (`APPROVED`). Rejected listings display the rejection reason to the owner.
  - **User Warnings & Bans (`/admin/users`)**: Issue real-time warnings (`WARNING`) or bans (`1, 3, 5, 7, 30, 90` days or Permanent) with mandatory reasons. Banned users are immediately disconnected, blocked from logging in with a detailed ban popup, and their listings stay hidden until the ban expires or is lifted.
  - **Support Tickets & Ban Appeals (`/support`, `/admin/tickets`)**: Signed-in users can open support tickets, and banned users can submit & track ban appeals directly from the ban popup.
  - **Reports (`/admin/reports`)**: Users can report listings or chat messages for admin review with quick sanction actions.
  - **Audit Log (`/admin/audit-logs`)**: Records every admin moderation, sanction, ticket, and role change.

## Run locally (without Docker)
Requirements: Node.js 20+, running PostgreSQL instance.
```bash
cd server && cp .env.example .env       # set DATABASE_URL, JWT_SECRET (only once!)
cp src/adminEmails.ts.example src/adminEmails.ts
npm install
npx prisma migrate deploy
npx prisma db seed
npm run dev                             # http://localhost:4000

cd client && cp .env.example .env       # set VITE_GOOGLE_MAPS_KEY (only once!)
npm install && npm run dev              # http://localhost:5173
```
Enable "Maps JavaScript API" in Google Cloud Console for your key.

## Requirements coverage
- Advanced filtering: multi-district selection, multi-select room presets (1+1, 2+1, 3+1, 4+1, 5+), custom room input (extracts room count from 2+1 format, e.g. 2 for 2+1), price range, area (m²), property type (Home/Commercial), and location → `server/src/listings.ts` (Prisma, indexed, paginated) & `client/src/pages/Search.tsx`
- Sorting options: by date (newest/oldest) and by price (low to high / high to low) → `server/src/listings.ts` & `client/src/pages/Search.tsx`
- Property location on map → `client/src/components/MapView.tsx`
- Appointment request management → `server/src/appointments.ts` + `client/src/pages/Dashboard.tsx`
- Unified user account: any user can both list properties for rent and request viewing appointments to rent properties (JWT authentication)
- Admin moderation, user sanctions, support tickets & ban appeals, reports, audit logs, and admin role management → `server/src/admin.ts`, `server/src/support.ts`, `server/src/reports.ts`, `client/src/pages/admin/*`
