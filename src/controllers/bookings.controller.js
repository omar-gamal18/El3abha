const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");

const {
  uploadToCloudinary,
  deleteFromCloudinary,
} = require("../utils/cloudinary");

const Venue = db.orm.public.Venue;
const Booking = db.orm.public.Booking;
const VenueSlot = db.orm.public.VenueSlot;
const BlockedSlot = db.orm.public.BlockedSlot;
const {
  dateString,
  intervalsOverlap,
  isActiveBooking,
  isFutureBooking,
  ownerBookingResponse,
  parseLocalDate,
  timeMinutes,
  weekdayForDate,
} = require("../utils/ownerApi");

const pad = (n) => String(n).padStart(2, "0");
const format = (mins) =>
  `${pad(Math.floor((mins % 1440) / 60))}:${pad(mins % 60)}`;

const generateSlots = (venue) => {
  const [oh, om] = venue.openingTime.split(":").map(Number);
  const [ch, cm] = venue.closingTime.split(":").map(Number);
  const open = oh * 60 + om;
  let close = ch * 60 + cm;
  if (close <= open) close += 1440;

  const slots = [];
  for (
    let s = open;
    s + venue.bookingDuration <= close;
    s += venue.bookingDuration
  ) {
    slots.push({
      startTime: format(s),
      endTime: format(s + venue.bookingDuration),
    });
  }
  return slots;
};

const getScheduleSlots = async (venue, date) => {
  const allSlots = await VenueSlot.where({ venueId: venue.id }).all();
  if (!allSlots.length) {
    return generateSlots(venue).map((slot) => ({
      ...slot,
      priceOverride: null,
    }));
  }
  return allSlots.filter(
    (slot) => slot.weekday === weekdayForDate(date) && slot.isActive,
  );
};

const isBlockedForTime = (blockedSlots, startTime, endTime) =>
  blockedSlots.some(
    (block) =>
      !block.startTime ||
      intervalsOverlap(
        timeMinutes(startTime),
        timeMinutes(endTime),
        timeMinutes(block.startTime),
        timeMinutes(block.endTime),
      ),
  );

exports.getVenueSlots = async (req, res, next) => {
  const venue = await Venue.first({ id: Number(req.params.id) });
  if (
    !venue ||
    venue.deletedAt ||
    venue.status !== "approved" ||
    !venue.isActive
  ) {
    return next(new AppError("Invalid venue", 404));
  }

  const requestedDate = String(req.query.date || "");
  const date = parseLocalDate(requestedDate);
  if (!date) return next(new AppError("Date must use YYYY-MM-DD format", 400));

  const [bookings, blockedSlots, scheduleSlots] = await Promise.all([
    Booking.where({ venueId: venue.id, date }).all(),
    BlockedSlot.where({ venueId: venue.id, date }).all(),
    getScheduleSlots(venue, requestedDate),
  ]);
  const now = new Date();
  const slots = scheduleSlots.map((slot) => {
    const taken = bookings.some(
      (booking) =>
        isActiveBooking(booking) &&
        intervalsOverlap(
          timeMinutes(booking.startTime),
          timeMinutes(booking.endTime),
          timeMinutes(slot.startTime),
          timeMinutes(slot.endTime),
        ),
    );
    const blocked = isBlockedForTime(
      blockedSlots,
      slot.startTime,
      slot.endTime,
    );
    const isPast = !isFutureBooking(
      { date: requestedDate, startTime: slot.startTime },
      now,
    );
    const status = taken
      ? "BOOKED"
      : blocked
        ? "BLOCKED"
        : isPast
          ? "PAST"
          : "AVAILABLE";
    return {
      startTime: slot.startTime,
      endTime: slot.endTime,
      price: slot.priceOverride ?? venue.hourlyPrice,
      status,
      available: status === "AVAILABLE",
    };
  });

  return sendSuccess(
    res,
    { data: { price: venue.hourlyPrice, slots } },
    "slots fetched",
  );
};

exports.createBooking = async (req, res, next) => {
  if (!req.file) return next(new AppError("Receipt image is required", 400));

  const { venueId, startTime, notes } = req.body;
  const localDate = String(req.body.date || "");
  const date = parseLocalDate(localDate);
  if (!date) return next(new AppError("Date must use YYYY-MM-DD format", 400));

  const venue = await Venue.first({ id: Number(venueId) });
  if (
    !venue ||
    venue.deletedAt ||
    venue.status !== "approved" ||
    !venue.isActive
  ) {
    return next(new AppError("Invalid venue", 404));
  }

  const slot = (await getScheduleSlots(venue, localDate)).find(
    (scheduled) => scheduled.startTime === startTime,
  );
  if (!slot) return next(new AppError("Invalid time slot", 400));

  if (!isFutureBooking({ date: localDate, startTime })) {
    return next(
      new AppError("Booking time must be in the future", 400, "SLOT_IN_PAST"),
    );
  }
  const [sameDateBookings, blockedSlots] = await Promise.all([
    Booking.where({ venueId: venue.id, date }).all(),
    BlockedSlot.where({ venueId: venue.id, date }).all(),
  ]);
  if (
    sameDateBookings.some(
      (booking) =>
        isActiveBooking(booking) &&
        intervalsOverlap(
          timeMinutes(booking.startTime),
          timeMinutes(booking.endTime),
          timeMinutes(slot.startTime),
          timeMinutes(slot.endTime),
        ),
    )
  ) {
    return next(new AppError("This slot is already booked", 409, "SLOT_TAKEN"));
  }
  if (isBlockedForTime(blockedSlots, slot.startTime, slot.endTime)) {
    return next(new AppError("This slot is blocked", 409, "SLOT_BLOCKED"));
  }
  const old = sameDateBookings.find(
    (booking) => booking.startTime === startTime,
  );
  if (old) await Booking.whereUnique({ id: old.id }).delete();

  const totalPrice =
    slot.priceOverride ??
    Math.round((venue.hourlyPrice * venue.bookingDuration) / 60);
  const depositPaid = Math.round(totalPrice * 0.2);

  const result = await uploadToCloudinary(req.file.buffer, "receipts");

  try {
    const booking = await Booking.create({
      playerId: req.user.id,
      venueId: venue.id,
      date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      totalPrice,
      depositPaid,
      remaining: totalPrice - depositPaid,
      notes: notes || null,
      receiptUrl: result.secure_url,
      receiptPublicId: result.public_id,
    });

    return sendSuccess(res, { data: { booking } }, "booking submitted", 201);
  } catch (error) {
    await deleteFromCloudinary(result.public_id).catch(console.error);
    throw error;
  }
};

exports.getMyBookings = async (req, res) => {
  const bookings = await Booking.where({ playerId: req.user.id })
    .include("venue")
    .all();

  return sendSuccess(res, { data: { bookings } }, "bookings fetched");
};

exports.getBookingById = async (req, res, next) => {
  const booking = await Booking.whereUnique({ id: Number(req.params.id) })
    .include("venue")
    .include("player")
    .first();
  if (!booking) return next(new AppError("Booking not found", 404));

  const authorized =
    req.user.role === "ADMIN" ||
    booking.playerId === req.user.id ||
    booking.venue.ownerId === req.user.id;
  if (!authorized) return next(new AppError("Booking not found", 404));

  const { receiptPublicId, ...bookingData } = booking;
  return sendSuccess(
    res,
    {
      data: {
        booking: {
          ...bookingData,
          player: {
            id: booking.player.id,
            name: booking.player.name,
            phone: booking.player.phone,
          },
          venue: {
            id: booking.venue.id,
            name: booking.venue.name,
            city: booking.venue.city,
            neighborhood: booking.venue.neighborhood,
          },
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
};

exports.getVenueBookings = async (req, res, next) => {
  const venue = await Venue.first({ id: Number(req.params.venueId) });
  if (!venue) return next(new AppError("Venue not found", 404));
  if (venue.ownerId !== req.user.id)
    return next(new AppError("Not allowed", 403));

  let bookings = await Booking.where({ venueId: venue.id })
    .include("player")
    .all();
  if (req.query.status) {
    bookings = bookings.filter((b) => b.status === req.query.status);
  }

  return sendSuccess(
    res,
    {
      data: {
        bookings: bookings.map((booking) => ({
          ...ownerBookingResponse({ ...booking, venue, player: booking.player }, true),
        })),
      },
    },
    "bookings fetched",
  );
};

exports.updateBookingStatus = async (req, res, next) => {
  return require("./ownerBooking.controller").updateBookingStatus(
    req,
    res,
    next,
  );
};
