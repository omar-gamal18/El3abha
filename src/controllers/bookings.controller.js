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
const PlatformSetting = db.orm.public.PlatformSetting;
const {
  dateString,
  expirePaymentHolds,
  intervalsOverlap,
  isActiveBooking,
  isFutureBooking,
  bookingAmounts,
  cairoWallTime,
  moneyFromCents,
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

const decimalToCents = (value) => {
  const text = String(value ?? "0.00");
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(text)) {
    throw new AppError("Configured service fee is invalid", 500);
  }
  const [whole, fraction = ""] = text.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents > 2147483647) {
    throw new AppError("Configured service fee is out of range", 500);
  }
  return cents;
};

const bookingPolicy = async () => {
  const [serviceFee, holdSetting] = await Promise.all([
    PlatformSetting.where({ key: "serviceFee" }).first(),
    PlatformSetting.where({ key: "bookingHoldMinutes" }).first(),
  ]);
  const serviceFeeCents = decimalToCents(
    serviceFee?.value || process.env.SERVICE_FEE || "0.00",
  );
  const configuredHoldMinutes =
    holdSetting?.value || process.env.BOOKING_HOLD_MINUTES || "15";
  const holdMinutes = Number(configuredHoldMinutes);
  if (!Number.isInteger(holdMinutes) || holdMinutes < 1 || holdMinutes > 1440) {
    throw new AppError("Configured booking hold is invalid", 500);
  }
  return { serviceFeeCents, holdMinutes };
};

const slotKey = (venueId, localDate, startTime) =>
  `${venueId}:${localDate}:${startTime}`;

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

  const [bookingRows, blockedSlots, scheduleSlots] = await Promise.all([
    Booking.where({ venueId: venue.id, date }).all(),
    BlockedSlot.where({ venueId: venue.id, date }).all(),
    getScheduleSlots(venue, requestedDate),
  ]);
  const bookings = await expirePaymentHolds(bookingRows);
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
  const [bookingRows, blockedSlots, policy] = await Promise.all([
    Booking.where({ venueId: venue.id, date }).all(),
    BlockedSlot.where({ venueId: venue.id, date }).all(),
    bookingPolicy(),
  ]);
  const sameDateBookings = await expirePaymentHolds(bookingRows);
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
  const venueFeeCents =
    slot.priceOverride !== null && slot.priceOverride !== undefined
      ? Number(slot.priceOverride) * 100
      : Math.round((venue.hourlyPrice * venue.bookingDuration * 100) / 60);
  const totalAmountCents = venueFeeCents + policy.serviceFeeCents;
  if (
    !Number.isSafeInteger(venueFeeCents) ||
    venueFeeCents < 1 ||
    totalAmountCents > 2147483647
  ) {
    return next(new AppError("Booking amount is out of range", 400));
  }
  const totalPrice = Math.round(totalAmountCents / 100);
  const holdExpiresAt = cairoWallTime(
    new Date(Date.now() + policy.holdMinutes * 60 * 1000),
  );

  let booking;
  try {
    booking = await db.transaction(async (tx) => {
      const txBooking = tx.orm.public.Booking;
      const txRows = await txBooking.where({ venueId: venue.id, date }).all();
      const currentRows = await expirePaymentHolds(txRows, txBooking);
      for (const existing of currentRows) {
        if (
          existing.startTime === slot.startTime &&
          isActiveBooking(existing) &&
          !existing.activeSlotKey
        ) {
          await txBooking.where({ id: existing.id }).update({
            activeSlotKey: slotKey(venue.id, localDate, slot.startTime),
          });
        }
      }
      if (
        currentRows.some(
          (existing) =>
            isActiveBooking(existing) &&
            intervalsOverlap(
              timeMinutes(existing.startTime),
              timeMinutes(existing.endTime),
              timeMinutes(slot.startTime),
              timeMinutes(slot.endTime),
            ),
        )
      ) {
        return null;
      }

      return txBooking.create({
        playerId: req.user.id,
        venueId: venue.id,
        date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        totalPrice,
        depositPaid: 0,
        remaining: 0,
        venueFeeCents,
        serviceFeeCents: policy.serviceFeeCents,
        totalAmountCents,
        currency: "EGP",
        holdExpiresAt,
        activeSlotKey: slotKey(venue.id, localDate, slot.startTime),
        paymentRecipientSnapshot: venue.paymentRecipient,
        paymentRecipientNameSnapshot: venue.paymentRecipientName,
        notes: notes || null,
        receiptUrl: null,
        receiptPublicId: null,
        status: "pending_payment",
      });
    });
  } catch (error) {
    const conflict = await Booking.where({
      activeSlotKey: slotKey(venue.id, localDate, slot.startTime),
    }).first();
    if (conflict) {
      return next(new AppError("This slot is already booked", 409, "SLOT_TAKEN"));
    }
    return next(error);
  }

  if (!booking) {
    return next(new AppError("This slot is already booked", 409, "SLOT_TAKEN"));
  }
  const {
    receiptPublicId,
    activeSlotKey,
    depositPaid,
    remaining,
    ...publicBooking
  } = booking;
  return sendSuccess(
    res,
    {
      data: {
        booking: {
          ...publicBooking,
          venueFee: moneyFromCents(venueFeeCents),
          serviceFee: moneyFromCents(policy.serviceFeeCents),
          totalAmount: moneyFromCents(totalAmountCents),
          currency: "EGP",
        },
      },
    },
    "booking held for payment",
    201,
  );
};

exports.submitBookingReceipt = async (req, res, next) => {
  if (!req.file) return next(new AppError("Receipt image is required", 400));
  const { buffer, mimetype } = req.file;
  const isJpeg =
    mimetype === "image/jpeg" &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  const isPng =
    mimetype === "image/png" &&
    buffer.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  const isPdf =
    mimetype === "application/pdf" &&
    buffer.toString("ascii", 0, 5) === "%PDF-";
  if (!isJpeg && !isPng && !isPdf) {
    return next(new AppError("Receipt content must be a valid JPG, PNG, or PDF", 400));
  }
  const id = Number(req.params.id);
  let receipt;
  try {
    let booking = await Booking.where({ id, playerId: req.user.id }).first();
    if (!booking) return next(new AppError("Booking not found", 404));
    if (booking.status === "pending_payment" && booking.holdExpiresAt) {
      [booking] = await expirePaymentHolds([booking]);
    }
    if (booking.status === "expired") {
      return next(new AppError("The payment hold has expired", 409, "SLOT_HOLD_EXPIRED"));
    }
    if (booking.status !== "pending_payment") {
      return next(new AppError("Booking is not awaiting payment", 409, "INVALID_STATE_TRANSITION"));
    }

    const resourceType = mimetype === "application/pdf" ? "raw" : "image";
    receipt = await uploadToCloudinary(
      req.file.buffer,
      "receipts",
      resourceType,
    );
    if (new Date(booking.holdExpiresAt) <= new Date()) {
      await deleteFromCloudinary(receipt.public_id, resourceType);
      return next(new AppError("The payment hold has expired", 409, "SLOT_HOLD_EXPIRED"));
    }
    const updated = await Booking.where({
      id,
      playerId: req.user.id,
      status: "pending_payment",
      holdExpiresAt: booking.holdExpiresAt,
    })
      .where((row) => row.holdExpiresAt.gt(new Date()))
      .update({
      status: "pending",
      holdExpiresAt: null,
      receiptUrl: receipt.secure_url,
      receiptPublicId: receipt.public_id,
      });
    if (!updated) {
      await deleteFromCloudinary(receipt.public_id, resourceType);
      return next(new AppError("Booking state changed; retry", 409, "INVALID_STATE_TRANSITION"));
    }
    const {
      receiptPublicId,
      activeSlotKey,
      depositPaid,
      remaining,
      ...publicBooking
    } = updated;
    return sendSuccess(
      res,
      {
        data: {
          booking: { ...publicBooking, ...bookingAmounts(updated) },
        },
      },
      "receipt submitted for review",
    );
  } catch (error) {
    if (receipt) {
      await deleteFromCloudinary(
        receipt.public_id,
        req.file.mimetype === "application/pdf" ? "raw" : "image",
      ).catch((cleanupError) => {
        console.error("Failed to clean up booking receipt", cleanupError);
      });
    }
    return next(error);
  }
};

exports.getMyBookings = async (req, res) => {
  const rows = await Booking.where({ playerId: req.user.id })
    .include("venue")
    .all();
  const bookings = await expirePaymentHolds(rows);

  return sendSuccess(
    res,
    {
      data: {
        bookings: bookings.map((booking) => {
          const {
            receiptPublicId,
            activeSlotKey,
            depositPaid,
            remaining,
            ...publicBooking
          } = booking;
          return {
            ...publicBooking,
            ...bookingAmounts(booking),
            venue: booking.venue
              ? {
                  id: booking.venue.id,
                  name: booking.venue.name,
                  city: booking.venue.city,
                  neighborhood: booking.venue.neighborhood,
                }
              : undefined,
          };
        }),
      },
    },
    "bookings fetched",
  );
};

exports.cancelMyBooking = async (req, res, next) => {
  const id = Number(req.params.id);
  let booking = await Booking.where({ id, playerId: req.user.id }).first();
  if (!booking) return next(new AppError("Booking not found", 404));
  if (booking.status === "pending_payment" && booking.holdExpiresAt) {
    [booking] = await expirePaymentHolds([booking]);
  }
  if (!["pending_payment", "pending", "confirmed"].includes(booking.status)) {
    return next(
      new AppError(
        "Booking cannot transition from its current state",
        409,
        "INVALID_STATE_TRANSITION",
      ),
    );
  }

  try {
    const updated = await db.transaction((tx) =>
      tx.orm.public.Booking.where({
        id: booking.id,
        playerId: req.user.id,
        status: booking.status,
      }).update({ status: "cancelled", activeSlotKey: null }),
    );
    if (!updated) {
      return next(
        new AppError(
          "Booking state changed; retry",
          409,
          "INVALID_STATE_TRANSITION",
        ),
      );
    }

    const {
      receiptPublicId,
      activeSlotKey,
      depositPaid,
      remaining,
      ...safeBooking
    } = updated;
    return sendSuccess(
      res,
      { data: { booking: { ...safeBooking, ...bookingAmounts(updated) } } },
      "booking cancelled",
    );
  } catch (error) {
    return next(error);
  }
};

exports.getBookingById = async (req, res, next) => {
  let booking = await Booking.whereUnique({ id: Number(req.params.id) })
    .include("venue")
    .include("player")
    .first();
  if (!booking) return next(new AppError("Booking not found", 404));

  const authorized =
    req.user.role === "ADMIN" ||
    booking.playerId === req.user.id ||
    booking.venue.ownerId === req.user.id;
  if (!authorized) return next(new AppError("Booking not found", 404));
  [booking] = await expirePaymentHolds([booking]);

  const {
    receiptPublicId,
    activeSlotKey,
    depositPaid,
    remaining,
    ...bookingData
  } = booking;
  return sendSuccess(
    res,
    {
      data: {
        booking: {
          ...bookingData,
          ...bookingAmounts(booking),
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
  bookings = await expirePaymentHolds(bookings);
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
