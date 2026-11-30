const db = require("../prismaClient");

const Venue = db.orm.public.Venue;
const Booking = db.orm.public.Booking;
const CAIRO_TIME_ZONE = "Africa/Cairo";

const cairoParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: CAIRO_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
};

const cairoDate = (date = new Date()) => {
  const parts = cairoParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const cairoTime = (date = new Date()) => {
  const parts = cairoParts(date);
  return `${parts.hour}:${parts.minute}`;
};

const cairoWallTime = (date) => {
  const parts = cairoParts(date);
  return new Date(
    Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
};

const parseLocalDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return date.toISOString().slice(0, 10) === value ? date : null;
};

const dateString = (date) => {
  if (typeof date === "string") return date.slice(0, 10);
  return new Date(date).toISOString().slice(0, 10);
};

const cairoLocalDateString = (date) => cairoDate(new Date(date));

const weekdayForDate = (date) => new Date(`${date}T00:00:00.000Z`).getUTCDay();

const timeMinutes = (time) => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(time));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

const intervalsOverlap = (startA, endA, startB, endB) =>
  startA < endB && startB < endA;

const moneyFromCents = (cents) => {
  const value = Number(cents);
  const whole = Math.floor(value / 100);
  const fraction = Math.abs(value % 100);
  return `${whole}.${String(fraction).padStart(2, "0")}`;
};

const bookingAmounts = (booking) => {
  const venueFeeCents =
    Number(booking.venueFeeCents) || Number(booking.totalPrice) * 100;
  const serviceFeeCents = Number(booking.serviceFeeCents) || 0;
  const totalAmountCents =
    Number(booking.totalAmountCents) || venueFeeCents + serviceFeeCents;
  return {
    venueFee: moneyFromCents(venueFeeCents),
    serviceFee: moneyFromCents(serviceFeeCents),
    totalAmount: moneyFromCents(totalAmountCents),
    currency: booking.currency || "EGP",
  };
};

const isFutureBooking = (booking, now = new Date()) => {
  const date = dateString(booking.date);
  return (
    date > cairoDate(now) ||
    (date === cairoDate(now) && booking.startTime > cairoTime(now))
  );
};

const isActiveBooking = (booking, now = new Date()) =>
  booking.status === "pending" ||
  booking.status === "confirmed" ||
  (booking.status === "pending_payment" &&
    booking.holdExpiresAt &&
    new Date(booking.holdExpiresAt) > now);

const expirePaymentHolds = async (bookings, model = Booking, now = new Date()) =>
  Promise.all(
    bookings.map(async (booking) => {
      if (
        booking.status !== "pending_payment" ||
        !booking.holdExpiresAt ||
        new Date(booking.holdExpiresAt) > now
      ) {
        return booking;
      }
      const expired = await model
        .where({
          id: booking.id,
          status: "pending_payment",
          holdExpiresAt: booking.holdExpiresAt,
        })
        .update({ status: "expired", activeSlotKey: null });
      return expired || (await model.where({ id: booking.id }).first()) || booking;
    }),
  );

const normalizeBookingState = (state) =>
  ({
    PENDING_REVIEW: "pending",
    PENDING_PAYMENT: "pending_payment",
    CONFIRMED: "confirmed",
    REJECTED: "rejected",
    CANCELLED: "cancelled",
    EXPIRED: "expired",
  })[state] || state;

const getOwnerVenues = async (ownerId, includeDeleted = false) =>
  Venue.where(
    includeDeleted ? { ownerId } : { ownerId, deletedAt: null },
  ).all();

const getOwnerBookings = async (ownerId) => {
  const venues = await getOwnerVenues(ownerId, true);
  const venueIds = venues.map((venue) => venue.id);
  if (!venueIds.length) return [];

  const bookings = await Booking.where((booking) => booking.venueId.in(venueIds))
    .include("venue")
    .include("player")
    .all();
  return expirePaymentHolds(bookings);
};

const ownerBookingResponse = (booking, includeReceipt = false) => {
  const result = {
    id: booking.id,
    venueId: booking.venueId,
    playerId: booking.playerId,
    date: booking.date,
    startTime: booking.startTime,
    endTime: booking.endTime,
    totalPrice: booking.totalPrice,
    ...bookingAmounts(booking),
    holdExpiresAt: booking.holdExpiresAt,
    notes: booking.notes,
    status: booking.status,
    rejectionReason: booking.rejectionReason,
    createdAt: booking.createdAt,
    venue: booking.venue
      ? {
          id: booking.venue.id,
          name: booking.venue.name,
          city: booking.venue.city,
          neighborhood: booking.venue.neighborhood,
        }
      : undefined,
    player: booking.player
      ? {
          id: booking.player.id,
          name: booking.player.name,
          phone: booking.player.phone,
        }
      : undefined,
  };
  if (includeReceipt) result.receiptUrl = booking.receiptUrl;
  return result;
};

const pagination = (query) => {
  const page = Number(query.page || 1);
  const limit = Number(query.limit || 10);
  if (!Number.isInteger(page) || page < 1) {
    throw new TypeError("Page must be a positive integer");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new TypeError("Limit must be between 1 and 50");
  }
  return { page, limit };
};

const pageItems = (items, page, limit) => ({
  items: items.slice((page - 1) * limit, page * limit),
  meta: {
    page,
    limit,
    total: items.length,
    totalPages: Math.ceil(items.length / limit),
  },
});

const sortItems = (items, sort, allowlist, defaultSort) => {
  const fields = sort ? String(sort).split(",") : [defaultSort];
  for (const field of fields) {
    const key = field.startsWith("-") ? field.slice(1) : field;
    if (!allowlist.includes(key)) {
      throw new TypeError(`Invalid sort field: ${key}`);
    }
  }

  return items.sort((left, right) => {
    for (const field of fields) {
      const descending = field.startsWith("-");
      const key = descending ? field.slice(1) : field;
      const value = (item) =>
        key.split(".").reduce((result, part) => result?.[part], item);
      const a = value(left);
      const b = value(right);
      let comparison = 0;
      if (typeof a === "number" && typeof b === "number") {
        comparison = a - b;
      } else {
        comparison = String(a ?? "").localeCompare(String(b ?? ""));
      }
      if (comparison) return descending ? -comparison : comparison;
    }
    return 0;
  });
};

module.exports = {
  CAIRO_TIME_ZONE,
  cairoDate,
  cairoLocalDateString,
  cairoTime,
  cairoWallTime,
  bookingAmounts,
  dateString,
  expirePaymentHolds,
  getOwnerBookings,
  getOwnerVenues,
  intervalsOverlap,
  isActiveBooking,
  isFutureBooking,
  moneyFromCents,
  normalizeBookingState,
  ownerBookingResponse,
  pageItems,
  pagination,
  parseLocalDate,
  sortItems,
  timeMinutes,
  weekdayForDate,
};
