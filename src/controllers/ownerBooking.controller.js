const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const {
  dateString,
  getOwnerBookings,
  normalizeBookingState,
  ownerBookingResponse,
  pageItems,
  pagination,
  sortItems,
} = require("../utils/ownerApi");

const filterBookings = (bookings, query) => {
  let results = bookings;
  const state = query.state || query.status;
  if (state) {
    results = results.filter(
      (booking) => booking.status === normalizeBookingState(state),
    );
  }
  if (query.venueId) {
    results = results.filter(
      (booking) => booking.venueId === Number(query.venueId),
    );
  }
  if (query.from) {
    results = results.filter(
      (booking) => dateString(booking.date) >= String(query.from).slice(0, 10),
    );
  }
  if (query.to) {
    results = results.filter(
      (booking) => dateString(booking.date) <= String(query.to).slice(0, 10),
    );
  }
  if (query.search) {
    const needle = String(query.search).toLocaleLowerCase();
    results = results.filter(
      (booking) =>
        booking.player.name.toLocaleLowerCase().includes(needle) ||
        booking.player.email.toLocaleLowerCase().includes(needle),
    );
  }
  return results;
};

exports.listBookings = async (req, res, next) => {
  try {
    const bookings = filterBookings(
      await getOwnerBookings(req.user.id),
      req.query,
    );
    const { page, limit } = pagination(req.query);
    sortItems(
      bookings,
      req.query.sort,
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
      { data: { bookings: items.map((booking) => ownerBookingResponse(booking)) } },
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
    const bookings = await getOwnerBookings(req.user.id);
    const booking = bookings.find(
      (row) => row.id === Number(req.params.id),
    );
    if (!booking) return next(new AppError("Booking not found", 404));
    return sendSuccess(
      res,
      {
        data: {
          booking: {
            ...ownerBookingResponse(booking, true),
            receiptAccess: { url: booking.receiptUrl },
            checkIn: {
              date: dateString(booking.date),
              startTime: booking.startTime,
              endTime: booking.endTime,
              available: booking.status === "confirmed",
            },
          },
        },
      },
      "booking retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

const decideBooking = async (req, res, next, status) => {
  const bookingId = Number(req.params.id);
  const rejectionReason =
    status === "rejected" ? String(req.body.rejectionReason).trim() : null;

  try {
    const ownedBookings = await getOwnerBookings(req.user.id);
    const booking = ownedBookings.find((row) => row.id === bookingId);
    if (!booking) return next(new AppError("Booking not found", 404));
    if (booking.status !== "pending") {
      return next(
        new AppError(
          "Booking is not awaiting review",
          409,
          "INVALID_STATE_TRANSITION",
        ),
      );
    }

    const updated = await db.transaction(async (tx) => {
      const txBooking = await tx.orm.public.Booking.where({
        id: booking.id,
        venueId: booking.venueId,
        status: "pending",
      }).update({
        status,
        rejectionReason,
        activeSlotKey: status === "rejected" ? null : booking.activeSlotKey,
      });
      if (!txBooking) return null;

      await tx.orm.public.AuditLog.create({
        actorId: req.user.id,
        entityType: "booking",
        entityId: booking.id,
        action: status,
        previousState: "pending",
        newState: status,
        reason: rejectionReason,
      });
      return txBooking;
    });

    if (!updated) {
      return next(
        new AppError(
          "Booking state changed; refresh and try again",
          409,
          "INVALID_STATE_TRANSITION",
        ),
      );
    }
    return sendSuccess(
      res,
      { data: { booking: ownerBookingResponse(updated) } },
      `booking ${status}`,
    );
  } catch (error) {
    return next(error);
  }
};

exports.confirmBooking = (req, res, next) =>
  decideBooking(req, res, next, "confirmed");

exports.rejectBooking = (req, res, next) =>
  decideBooking(req, res, next, "rejected");

exports.updateBookingStatus = (req, res, next) => {
  const { status, rejectionReason } = req.body;
  if (!["confirmed", "rejected"].includes(status)) {
    return next(
      new AppError("Status must be confirmed or rejected", 400),
    );
  }
  if (
    status === "rejected" &&
    (typeof rejectionReason !== "string" ||
      rejectionReason.trim().length < 5 ||
      rejectionReason.trim().length > 500)
  ) {
    return next(new AppError("A valid rejection reason is required", 400));
  }
  return decideBooking(req, res, next, status);
};
