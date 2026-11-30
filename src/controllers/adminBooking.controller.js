const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const {
  audit,
  normalizeText,
} = require("../utils/adminApi");
const {
  dateString,
  bookingAmounts,
  expirePaymentHolds,
  normalizeBookingState,
  pageItems,
  pagination,
  sortItems,
} = require("../utils/ownerApi");

const Booking = db.orm.public.Booking;

const safeBooking = (booking, withReceipt = false) => {
  const {
    receiptPublicId,
    activeSlotKey,
    depositPaid,
    remaining,
    ...result
  } = booking;
  Object.assign(result, bookingAmounts(booking));
  if (booking.player) {
    result.player = {
      id: booking.player.id,
      name: booking.player.name,
      phone: booking.player.phone,
    };
  }
  if (booking.venue) {
    const {
      paymentRecipient,
      paymentRecipientName,
      ...venue
    } = booking.venue;
    result.venue = {
      id: venue.id,
      name: venue.name,
      city: venue.city,
      neighborhood: venue.neighborhood,
    };
  }
  if (!withReceipt) delete result.receiptUrl;
  return result;
};

const filterBookings = (bookings, query) => {
  let result = bookings;
  const state = query.state || query.status;
  if (state) {
    const normalized = normalizeBookingState(state);
    result = result.filter((booking) => booking.status === normalized);
  }
  if (query.venueId) {
    result = result.filter(
      (booking) => booking.venueId === Number(query.venueId),
    );
  }
  if (query.from) {
    result = result.filter(
      (booking) => dateString(booking.date) >= String(query.from).slice(0, 10),
    );
  }
  if (query.to) {
    result = result.filter(
      (booking) => dateString(booking.date) <= String(query.to).slice(0, 10),
    );
  }
  if (query.search) {
    const needle = normalizeText(query.search).toLocaleLowerCase();
    result = result.filter(
      (booking) =>
        booking.player.name.toLocaleLowerCase().includes(needle) ||
        booking.player.email.toLocaleLowerCase().includes(needle) ||
        booking.venue.name.toLocaleLowerCase().includes(needle),
    );
  }
  return result;
};

exports.listBookings = async (req, res, next) => {
  try {
    const bookings = filterBookings(
      await expirePaymentHolds(
        await Booking.include("venue").include("player").all(),
      ),
      req.query,
    );
    const { page, limit } = pagination(req.query);
    sortItems(
      bookings,
      req.query.sort || "-createdAt",
      [
        "date",
        "createdAt",
        "status",
        "totalPrice",
        "venue.name",
        "player.name",
      ],
      "-createdAt",
    );
    const { items, meta } = pageItems(bookings, page, limit);
    return sendSuccess(
      res,
      { data: { bookings: items.map((booking) => safeBooking(booking)) } },
      "bookings retrieved",
      200,
      meta,
    );
  } catch (error) {
    return next(error);
  }
};

exports.getBooking = async (req, res, next) => {
  try {
    let booking = await Booking.where({ id: Number(req.params.id) })
      .include("venue")
      .include("player")
      .first();
    if (!booking) return next(new AppError("Booking not found", 404));
    [booking] = await expirePaymentHolds([booking]);
    return sendSuccess(
      res,
      {
        data: {
          booking: {
            ...safeBooking(booking, true),
            receiptAccess: { url: booking.receiptUrl },
          },
        },
      },
      "booking retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

const decideBooking = async (req, res, next, action) => {
  const id = Number(req.params.id);
  const current = await Booking.where({ id }).first();
  if (!current) return next(new AppError("Booking not found", 404));

  const status = action === "reject" ? "rejected" : "cancelled";
  const allowed = action === "reject"
    ? ["pending"]
    : ["pending_payment", "pending", "confirmed"];
  if (!allowed.includes(current.status)) {
    return next(
      new AppError(
        "Booking cannot transition from its current state",
        409,
        "INVALID_STATE_TRANSITION",
      ),
    );
  }
  const reason =
    action === "reject"
      ? normalizeText(req.body.rejectionReason)
      : normalizeText(req.body.reason) || null;
  if (action === "reject" && !reason) {
    return next(new AppError("Rejection reason is required", 400));
  }

  try {
    const updated = await db.transaction(async (tx) => {
      const result = await tx.orm.public.Booking.where({
        id,
        status: current.status,
      }).update({
        status,
        rejectionReason: action === "reject" ? reason : current.rejectionReason,
        activeSlotKey: status === "rejected" || status === "cancelled"
          ? null
          : current.activeSlotKey,
      });
      if (!result) return null;
      await audit(
        tx,
        req.user.id,
        "booking",
        id,
        `booking.admin.${action}`,
        current.status,
        status,
        reason,
      );
      return result;
    });
    if (!updated) {
      return next(
        new AppError(
          "Booking state changed; retry",
          409,
          "INVALID_STATE_TRANSITION",
        ),
      );
    }
    return sendSuccess(
      res,
      { data: { booking: safeBooking(updated) } },
      `booking ${status}`,
    );
  } catch (error) {
    return next(error);
  }
};

exports.rejectBooking = (req, res, next) =>
  decideBooking(req, res, next, "reject");
exports.cancelBooking = (req, res, next) =>
  decideBooking(req, res, next, "cancel");
