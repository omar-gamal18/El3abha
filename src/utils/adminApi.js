const db = require("../prismaClient");
const {
  cairoDate,
  cairoLocalDateString,
  dateString,
  expirePaymentHolds,
  moneyFromCents,
  pageItems,
  pagination,
  sortItems,
} = require("./ownerApi");

const AuditLog = db.orm.public.AuditLog;
const Category = db.orm.public.SportCategoryRecord;
const defaults = [
  "football",
  "basketball",
  "padel",
  "tennis",
  "squash",
  "volleyball",
];

const ensureDefaultCategories = async () => {
  for (const name of defaults) {
    await Category.upsert({
      conflictOn: ["slug"],
      create: {
        slug: name,
        name,
        normalizedName: name,
        description: null,
        isActive: true,
      },
      update: {},
    });
  }
};

const normalizeText = (value) => String(value || "").trim();

const audit = async (
  tx,
  actorId,
  entityType,
  entityId,
  action,
  previousState = null,
  newState = null,
  reason = null,
) =>
  tx.orm.public.AuditLog.create({
    actorId,
    entityType,
    entityId,
    action,
    previousState,
    newState,
    reason,
  });

const listAudit = async (query) => {
  let rows = await AuditLog.all();
  if (query.action) rows = rows.filter((row) => row.action === query.action);
  if (query.from) {
    rows = rows.filter(
      (row) =>
        cairoLocalDateString(row.createdAt) >=
        String(query.from).slice(0, 10),
    );
  }
  if (query.to) {
    rows = rows.filter(
      (row) =>
        cairoLocalDateString(row.createdAt) <=
        String(query.to).slice(0, 10),
    );
  }
  const { page, limit } = pagination(query);
  sortItems(rows, query.sort || "-createdAt", ["createdAt", "action"], "-createdAt");
  return pageItems(rows, page, limit);
};

const inDateRange = (date, from, to) => {
  const value = dateString(date);
  return (!from || value >= String(from).slice(0, 10)) &&
    (!to || value <= String(to).slice(0, 10));
};

const normalizeCsvCell = (value) => {
  const text = String(value ?? "");
  const safeText = /^[\s\u0000-\u001f]*[=+\-@]/.test(text)
    ? `'${text}`
    : text;
  return `"${safeText.replace(/"/g, '""')}"`;
};

const adminReport = async ({ from, to } = {}) => {
  const [bookings, venues] = await Promise.all([
    db.orm.public.Booking.include("venue").all(),
    db.orm.public.Venue.all(),
  ]);
  const filtered = (await expirePaymentHolds(bookings)).filter((booking) =>
    inDateRange(booking.date, from, to),
  );
  const confirmed = filtered.filter((booking) => booking.status === "confirmed");
  const pending = filtered.filter((booking) => booking.status === "pending");
  const pendingPayment = filtered.filter(
    (booking) => booking.status === "pending_payment",
  );
  const amountCents = (booking) =>
    Number(booking.totalAmountCents) || Number(booking.totalPrice) * 100;
  const revenueByDay = new Map();
  for (const booking of filtered) {
    const date = dateString(booking.date);
    const day = revenueByDay.get(date) || {
      date,
      confirmedAmountCents: 0,
      pendingAmountCents: 0,
      pendingPaymentAmountCents: 0,
      rejectedAmountCents: 0,
    };
    if (booking.status === "confirmed") {
      day.confirmedAmountCents += amountCents(booking);
    } else if (booking.status === "pending") {
      day.pendingAmountCents += amountCents(booking);
    } else if (booking.status === "pending_payment") {
      day.pendingPaymentAmountCents += amountCents(booking);
    } else if (booking.status === "rejected") {
      day.rejectedAmountCents += amountCents(booking);
    }
    revenueByDay.set(date, day);
  }

  const bySport = new Map();
  const byVenue = new Map();
  const venueMap = new Map(venues.map((venue) => [venue.id, venue]));
  for (const booking of filtered) {
    const venue = venueMap.get(booking.venueId);
    if (!venue) continue;
    const sport = bySport.get(venue.sportCategory) || {
      sportCategory: venue.sportCategory,
      bookings: 0,
      confirmedAmountCents: 0,
    };
    sport.bookings += 1;
    if (booking.status === "confirmed") {
      sport.confirmedAmountCents += amountCents(booking);
    }
    bySport.set(venue.sportCategory, sport);

    const performance = byVenue.get(venue.id) || {
      venueId: venue.id,
      venueName: venue.name,
      bookings: 0,
      confirmedAmountCents: 0,
    };
    performance.bookings += 1;
    if (booking.status === "confirmed") {
      performance.confirmedAmountCents += amountCents(booking);
    }
    byVenue.set(venue.id, performance);
  }

  const total = (rows) =>
    moneyFromCents(rows.reduce((amount, booking) => amount + amountCents(booking), 0));
  return {
    summary: {
      bookings: filtered.length,
      confirmedBookings: confirmed.length,
      pendingBookings: pending.length,
      pendingPaymentBookings: pendingPayment.length,
      confirmedRevenue: total(confirmed),
      pendingAmount: total(pending),
      pendingPaymentAmount: total(pendingPayment),
      rejectedAmount: total(
        filtered.filter((booking) => booking.status === "rejected"),
      ),
      currency: "EGP",
    },
    revenueByDay: [...revenueByDay.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((row) => ({
        date: row.date,
        confirmedAmount: moneyFromCents(row.confirmedAmountCents),
        pendingAmount: moneyFromCents(row.pendingAmountCents),
        pendingPaymentAmount: moneyFromCents(row.pendingPaymentAmountCents),
        rejectedAmount: moneyFromCents(row.rejectedAmountCents),
        currency: "EGP",
      })),
    bookingsBySport: [...bySport.values()]
      .sort((a, b) => a.sportCategory.localeCompare(b.sportCategory))
      .map((row) => ({
        sportCategory: row.sportCategory,
        bookings: row.bookings,
        confirmedAmount: moneyFromCents(row.confirmedAmountCents),
        currency: "EGP",
      })),
    topVenues: [...byVenue.values()]
      .sort((a, b) => b.confirmedAmountCents - a.confirmedAmountCents)
      .slice(0, 10)
      .map((row) => ({
        venueId: row.venueId,
        venueName: row.venueName,
        bookings: row.bookings,
        confirmedAmount: moneyFromCents(row.confirmedAmountCents),
        currency: "EGP",
      })),
  };
};

const reportCsv = (report) => {
  const rows = [
    ["type", "date_or_name", "bookings", "confirmed_amount", "pending_amount", "pending_payment_amount", "rejected_amount", "currency"],
    ...report.revenueByDay.map((row) => [
      "revenue_by_day",
      row.date,
      "",
      row.confirmedAmount,
      row.pendingAmount,
      row.pendingPaymentAmount,
      row.rejectedAmount,
      row.currency,
    ]),
    ...report.bookingsBySport.map((row) => [
      "bookings_by_sport",
      row.sportCategory,
      row.bookings,
      row.confirmedAmount,
      "",
      "",
      "",
      row.currency,
    ]),
    ...report.topVenues.map((row) => [
      "top_venue",
      row.venueName,
      row.bookings,
      row.confirmedAmount,
      "",
      "",
      "",
      row.currency,
    ]),
  ];
  return rows.map((row) => row.map(normalizeCsvCell).join(",")).join("\r\n");
};

module.exports = {
  adminReport,
  audit,
  cairoDate,
  ensureDefaultCategories,
  inDateRange,
  listAudit,
  normalizeCsvCell,
  normalizeText,
  reportCsv,
};
