const AppError = require("../utils/AppError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");

const {
  uploadToCloudinary,
  deleteFromCloudinary,
} = require("../utils/cloudinary");

const Venue = db.orm.public.Venue;
const Booking = db.orm.public.Booking;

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

exports.getVenueSlots = async (req, res, next) => {
  const venue = await Venue.first({ id: Number(req.params.id) });
  if (!venue || venue.status !== "approved" || !venue.isActive) {
    return next(new AppError("Invalid venue", 404));
  }

  const bookings = await Booking.where({
    venueId: venue.id,
    date: new Date(req.query.date),
  }).all();

  const taken = bookings
    .filter((b) => b.status === "pending" || b.status === "confirmed")
    .map((b) => b.startTime);

  const slots = generateSlots(venue).map((s) => ({
    ...s,
    available: !taken.includes(s.startTime),
  }));

  return sendSuccess(
    res,
    { data: { price: venue.hourlyPrice, slots } },
    "slots fetched",
  );
};

exports.createBooking = async (req, res, next) => {
  if (!req.file) return next(new AppError("Receipt image is required", 400));

  const { venueId, startTime, notes } = req.body;
  const date = new Date(req.body.date);

  const venue = await Venue.first({ id: Number(venueId) });
  if (!venue || venue.status !== "approved" || !venue.isActive) {
    return next(new AppError("Invalid venue", 404));
  }

  const slot = generateSlots(venue).find((s) => s.startTime === startTime);
  if (!slot) return next(new AppError("Invalid time slot", 400));

  const old = await Booking.first({ venueId: venue.id, date, startTime });
  if (old && (old.status === "pending" || old.status === "confirmed")) {
    return next(new AppError("This slot is already booked", 409));
  }
  if (old) await Booking.whereUnique({ id: old.id }).delete();

  const totalPrice = Math.round(
    (venue.hourlyPrice * venue.bookingDuration) / 60,
  );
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

  return sendSuccess(res, { data: { bookings } }, "bookings fetched");
};

exports.updateBookingStatus = async (req, res, next) => {
  const { status, rejectionReason } = req.body;

  if (!["confirmed", "rejected"].includes(status)) {
    return next(new AppError("Status must be confirmed or rejected", 400));
  }
  if (status === "rejected" && !rejectionReason) {
    return next(new AppError("Rejection reason is required", 400));
  }

  const booking = await Booking.first({ id: Number(req.params.id) });
  if (!booking) return next(new AppError("Booking not found", 404));

  const venue = await Venue.first({ id: booking.venueId });
  if (venue.ownerId !== req.user.id)
    return next(new AppError("Not allowed", 403));
  if (booking.status !== "pending") {
    return next(new AppError("Booking already reviewed", 400));
  }

  const updated = await Booking.whereUnique({ id: booking.id }).update({
    status,
    rejectionReason: status === "rejected" ? rejectionReason : null,
  });

  return sendSuccess(res, { data: { booking: updated } }, `booking ${status}`);
};
