// Demo data: demo owner accounts, demo admin account, and sample home/commercial listings across Adana.
// Run with: docker compose exec api npx prisma db seed
// Safe to run again: it first removes the demo owner accounts and everything they own, and upserts the demo admin.
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import fs from "fs";
import path from "path";
import { TURKISH_HOMES } from "./seed-turkish-homes";

const prisma = new PrismaClient();

// Demo-only credentials, documented in the README. Never use them for real accounts.
const DEMO_PASSWORD = "demo1234";
const DEMO_ADMIN_EMAIL = "admin@example.com";
const DEMO_ADMIN_PASSWORD = process.env.DEMO_ADMIN_PASSWORD || "admin1234";

const OWNERS = [
  { key: "office", name: "Demo Emlak Ofisi", email: "demo.emlak@example.com", phone: "05550000001" },
  { key: "person", name: "Ayşe Yılmaz (Demo)", email: "demo.ayse@example.com", phone: "05550000002" },
  { key: "agency", name: "Seyhan Gayrimenkul (Demo)", email: "demo.seyhan@example.com", phone: "05550000003" },
  { key: "owner1", name: "Mehmet Kaya (Demo)", email: "demo.mehmet@example.com", phone: "05550000004" },
  { key: "owner2", name: "Zeynep Arslan (Demo)", email: "demo.zeynep@example.com", phone: "05550000005" },
  { key: "owner3", name: "Hasan Demir (Demo)", email: "demo.hasan@example.com", phone: "05550000006" },
] as const;

type OwnerKey = (typeof OWNERS)[number]["key"];

export interface SeedListing {
  owner: OwnerKey;
  type: "HOME" | "OFFICE";
  title: string;
  description: string;
  price: number;
  area: number;
  rooms: number;
  district: string;
  neighborhood: string;
  address: string;
  lat: number;
  lng: number;
  photos: string[]; // file names in prisma/seed-images
}

const LISTINGS: SeedListing[] = [
  {
    owner: "office",
    type: "HOME",
    title: "Turgut Özal'da site içinde 3+1 daire",
    description:
      "Havuzlu ve güvenlikli site içinde, güney cepheli 3+1 daire.\n\nAçık mutfak, ebeveyn banyosu, iki balkon\nKapalı otopark, 7/24 güvenlik\nOkullara ve Turgut Özal Bulvarı'na yürüme mesafesinde\n\nAidat: 1.500 ₺ · Depozito: 2 kira",
    price: 32000,
    area: 145,
    rooms: 3,
    district: "Çukurova",
    neighborhood: "Mahfesığmaz Mahallesi",
    address: "Turgut Özal Blv. yakını",
    lat: 37.0447,
    lng: 35.30255,
    photos: ["turgutozal-salon", "turgutozal-yemek", "turgutozal-yatak"],
  },
  {
    owner: "person",
    type: "HOME",
    title: "Güzelyalı'da eşyalı 1+1 daire",
    description:
      "Tek kişi ya da çift için uygun, tamamen eşyalı 1+1 daire.\n\nBeyaz eşyalar mevcut\nDoğalgaz kombi\nToplu taşımaya 2 dakika\n\nAidat: 600 ₺",
    price: 17500,
    area: 65,
    rooms: 1,
    district: "Çukurova",
    neighborhood: "Güzelyalı Mahallesi",
    address: "",
    lat: 37.04933,
    lng: 35.28851,
    photos: ["guzelyali-salon", "guzelyali-mutfak"],
  },
  {
    owner: "person",
    type: "HOME",
    title: "Reşatbey'de asansörlü binada 2+1",
    description:
      "Şehir merkezinde, asansörlü binanın 4. katında 2+1 daire.\n\nYeni yapılmış mutfak\nGeniş salon\nÇarşıya ve hastanelere yakın\n\nAidat: 750 ₺",
    price: 22000,
    area: 110,
    rooms: 2,
    district: "Seyhan",
    neighborhood: "Reşatbey Mahallesi",
    address: "",
    lat: 36.99874,
    lng: 35.32786,
    photos: ["resatbey-salon", "resatbey-mutfak", "resatbey-yatak"],
  },
  {
    owner: "office",
    type: "HOME",
    title: "Ziyapaşa'da yeni binada 3+1 daire",
    description:
      "2024 yapımı binada, ilk kez kiraya verilecek 3+1 daire.\n\nYerden ısıtma\nAnkastre mutfak\nOtopark ve jeneratör\n\nAidat: 1.200 ₺ · Depozito: 2 kira",
    price: 28000,
    area: 135,
    rooms: 3,
    district: "Seyhan",
    neighborhood: "Ziyapaşa Mahallesi",
    address: "",
    lat: 37.00855,
    lng: 35.32557,
    photos: ["ziyapasa-bina", "ziyapasa-salon", "ziyapasa-mutfak"],
  },
  {
    owner: "person",
    type: "HOME",
    title: "Sinanpaşa'da bahçeli müstakil ev",
    description:
      "Tek katlı, 200 m² bahçe içinde müstakil ev.\n\n3 oda, 1 salon\nAraç girişi olan bahçe\nEvcil hayvana uygun",
    price: 19000,
    area: 160,
    rooms: 3,
    district: "Yüreğir",
    neighborhood: "Sinanpaşa Mahallesi",
    address: "",
    lat: 36.99306,
    lng: 35.34713,
    photos: ["sinanpasa-dis", "sinanpasa-salon", "sinanpasa-mutfak"],
  },
  {
    owner: "office",
    type: "HOME",
    title: "Gültepe'de öğrenciye uygun 2+1",
    description:
      "Çukurova Üniversitesi'ne servisle 10 dakika, öğrenciye uygun 2+1 daire.\n\nEşyalı\nİnternet altyapısı hazır\nAylık ödeme",
    price: 15000,
    area: 95,
    rooms: 2,
    district: "Sarıçam",
    neighborhood: "Gültepe Mahallesi",
    address: "",
    lat: 37.03091,
    lng: 35.39021,
    photos: ["gultepe-oda", "gultepe-mutfak"],
  },
  {
    owner: "office",
    type: "OFFICE",
    title: "Cemalpaşa'da 120 m² ofis katı",
    description:
      "İş merkezinde, bölmeli 120 m² ofis katı.\n\n4 çalışma odası ve bekleme alanı\nMerkezi klima\nAsansör ve otopark",
    price: 35000,
    area: 120,
    rooms: 4,
    district: "Seyhan",
    neighborhood: "Cemalpaşa Mahallesi",
    address: "",
    lat: 37.00387,
    lng: 35.32525,
    photos: ["cemalpasa-ofis", "cemalpasa-bekleme"],
  },
  {
    owner: "office",
    type: "OFFICE",
    title: "Toros'ta plaza katında 250 m² açık ofis",
    description:
      "Plaza binasında, tek kat 250 m² açık ofis.\n\nToplantı salonu ve mutfak\nFiber internet\nGüvenlik ve resepsiyon hizmeti binaya dahil",
    price: 65000,
    area: 250,
    rooms: 6,
    district: "Çukurova",
    neighborhood: "Toros Mahallesi",
    address: "",
    lat: 37.03104,
    lng: 35.30673,
    photos: ["toros-acikofis", "toros-toplanti"],
  },
  {
    owner: "person",
    type: "OFFICE",
    title: "Kurtuluş'ta cadde üzeri 80 m² dükkân",
    description:
      "Yaya trafiği yoğun caddede, geniş vitrinli 80 m² dükkân.\n\nWC ve küçük depo alanı\nHer sektöre uygun\nDepozito: 3 kira",
    price: 40000,
    area: 80,
    rooms: 1,
    district: "Seyhan",
    neighborhood: "Kurtuluş Mahallesi",
    address: "",
    lat: 36.99962,
    lng: 35.32096,
    photos: ["kurtulus-vitrin"],
  },
  {
    owner: "office",
    type: "OFFICE",
    title: "Beyazevler'de AVM içinde 45 m² mağaza",
    description:
      "Alışveriş merkezinin giriş katında 45 m² mağaza.\n\nYürüyen merdiven karşısı\nOrtak alan giderleri: 2.000 ₺",
    price: 30000,
    area: 45,
    rooms: 1,
    district: "Çukurova",
    neighborhood: "Beyazevler Mahallesi",
    address: "",
    lat: 37.02879,
    lng: 35.31661,
    photos: ["beyazevler-avm"],
  },
  {
    owner: "office",
    type: "OFFICE",
    title: "Kazım Karabekir'de 600 m² depo",
    description:
      "Çevre yoluna yakın, tır girişine uygun 600 m² depo.\n\nYükseklik 8 m\nEpoksi zemin\n2 yükleme kapısı ve 30 m² ofis bölümü",
    price: 55000,
    area: 600,
    rooms: 1,
    district: "Yüreğir",
    neighborhood: "Kazım Karabekir Mahallesi",
    address: "",
    lat: 37.00384,
    lng: 35.3537,
    photos: ["kazimkarabekir-depo", "kazimkarabekir-depo2"],
  },
];

// Sample listings waiting in the Admin Panel moderation queue
const PENDING_SAMPLE_LISTINGS: SeedListing[] = [
  {
    owner: "owner1",
    type: "HOME",
    title: "Güzelyalı'da göl manzaralı yeni 2+1 daire (Onay Bekliyor)",
    description:
      "Admin onay akışını test etmek için oluşturulmuş örnek ilan.\n\nGeniş balkon, ankastre mutfak, kapalı otopark.\nAdmin panelinden onaylandığında aramada görünür hale gelir.",
    price: 26500,
    area: 115,
    rooms: 2,
    district: "Çukurova",
    neighborhood: "Güzelyalı Mahallesi",
    address: "Turgut Özal Blv. civarı",
    lat: 37.0472,
    lng: 35.2912,
    photos: ["guzelyali-salon", "guzelyali-mutfak"],
  },
  {
    owner: "owner2",
    type: "OFFICE",
    title: "Reşatbey'de modern 90 m² avukatlık/danışmanlık ofisi (Onay Bekliyor)",
    description:
      "Admin onay akışını test etmek için oluşturulmuş örnek işyeri ilanı.\n\nAdliye ve merkeze yürüme mesafesinde, 3 oda, klimalı.",
    price: 29000,
    area: 90,
    rooms: 3,
    district: "Seyhan",
    neighborhood: "Reşatbey Mahallesi",
    address: "Atatürk Cad. yakını",
    lat: 36.9994,
    lng: 35.3264,
    photos: ["cemalpasa-ofis"],
  },
];

const imagesDir = path.join(__dirname, "seed-images");
const uploadsDir = path.join(process.cwd(), "uploads");

/** Copy a seed photo into uploads/ under a fresh name, as an upload would be stored. */
function storePhoto(name: string): string {
  const fileName = `seed-${path.basename(name)}-${Date.now()}-${Math.round(Math.random() * 1e6)}.jpg`;
  fs.copyFileSync(path.join(imagesDir, `${name}.jpg`), path.join(uploadsDir, fileName));
  return `/uploads/${fileName}`;
}

async function main() {
  fs.mkdirSync(uploadsDir, { recursive: true });
  const emails = OWNERS.map((o) => o.email);

  // Upsert demo admin account so admin panel is ready immediately
  const adminPasswordHash = await bcrypt.hash(DEMO_ADMIN_PASSWORD, 10);
  const demoAdmin = await prisma.user.upsert({
    where: { email: DEMO_ADMIN_EMAIL },
    update: {
      role: "ADMIN",
      isPermanentlyBanned: false,
      bannedUntil: null,
      banReason: null,
    },
    create: {
      name: "Platform Admin (Demo)",
      email: DEMO_ADMIN_EMAIL,
      phone: "05550000099",
      phoneNormalized: "+905550000099",
      password: adminPasswordHash,
      role: "ADMIN",
      emailVerifiedAt: new Date(),
      phoneVerifiedAt: new Date(),
    },
  });

  // Remove an earlier demo seed (and its photo files) before inserting again.
  const old = await prisma.listing.findMany({ where: { owner: { email: { in: emails } } }, select: { photos: true } });
  old.flatMap((l) => l.photos).forEach((p) => fs.rmSync(path.join(process.cwd(), p), { force: true }));
  const oldUsers = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
  const ids = oldUsers.map((u) => u.id);
  if (ids.length > 0) {
    await prisma.report.deleteMany({ where: { OR: [{ reporterId: { in: ids } }, { targetUserId: { in: ids } }] } });
    await prisma.supportTicket.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userSanction.deleteMany({ where: { userId: { in: ids } } });
    await prisma.message.deleteMany({ where: { OR: [{ senderId: { in: ids } }, { receiverId: { in: ids } }] } });
    await prisma.appointment.deleteMany({ where: { OR: [{ seekerId: { in: ids } }, { listing: { ownerId: { in: ids } } }] } });
    await prisma.listing.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }

  const password = await bcrypt.hash(DEMO_PASSWORD, 10);
  const ownerIds = {} as Record<OwnerKey, number>;
  for (const o of OWNERS) {
    const user = await prisma.user.create({
      data: {
        name: o.name,
        email: o.email,
        phone: o.phone,
        password,
        role: "USER",
      },
    });
    ownerIds[o.key] = user.id;
  }

  // Spread creation dates over the last weeks so "latest listings" has an order.
  const now = Date.now();
  const approvedAt = new Date();
  // Residential listings come first so they appear as the newest on the home page.
  const all = [...TURKISH_HOMES, ...LISTINGS];
  for (const [i, l] of all.entries()) {
    await prisma.listing.create({
      data: {
        title: l.title,
        description: l.description,
        type: l.type,
        price: l.price,
        area: l.area,
        rooms: l.rooms,
        city: "Adana",
        district: l.district,
        neighborhood: l.neighborhood,
        address: l.address,
        lat: l.lat,
        lng: l.lng,
        photos: l.photos.map(storePhoto),
        ownerId: ownerIds[l.owner],
        status: "APPROVED",
        reviewedAt: approvedAt,
        reviewedById: demoAdmin.id,
        createdAt: new Date(now - (i + 1) * 20 * 60 * 60 * 1000),
      },
    });
  }

  for (const [i, l] of PENDING_SAMPLE_LISTINGS.entries()) {
    await prisma.listing.create({
      data: {
        title: l.title,
        description: l.description,
        type: l.type,
        price: l.price,
        area: l.area,
        rooms: l.rooms,
        city: "Adana",
        district: l.district,
        neighborhood: l.neighborhood,
        address: l.address,
        lat: l.lat,
        lng: l.lng,
        photos: l.photos.map(storePhoto),
        ownerId: ownerIds[l.owner],
        status: "PENDING",
        createdAt: new Date(now - (i + 1) * 60 * 60 * 1000),
      },
    });
  }

  console.log(
    `Seeded demo admin (${DEMO_ADMIN_EMAIL} / ${DEMO_ADMIN_PASSWORD}), ${OWNERS.length} demo owners, ${all.length} approved listings, and ${PENDING_SAMPLE_LISTINGS.length} pending listings.`
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
