const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const {
  deleteFromCloudinary,
  getOptimizedImageUrl,
  uploadToCloudinary,
} = require("../utils/cloudinary");
const {
  dateString,
  getOwnerBookings,
  getOwnerVenues,
  intervalsOverlap,
  isActiveBooking,
  isFutureBooking,
  moneyFromCents,
  pageItems,
  pagination,
  parseLocalDate,
  sortItems,
  timeMinutes,
  weekdayForDate,
} = require("../utils/ownerApi");

const Venue = db.orm.public.Venue;
const VenueSlot = db.orm.public.VenueSlot;
const BlockedSlot = db.orm.public.BlockedSlot;

const photosFromRequest = (req) => {
  if (Array.isArray(req.files)) return req.files;
  if (!req.files) return [];
  return Object.values(req.files).flat();
};

const validPhoto = ({ buffer, mimetype }) => {
  if (!buffer || buffer.length < 12) return false;
  if (mimetype === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimetype === "image/png") {
    return buffer.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  }
  return (
    mimetype === "image/webp" &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  );
};

const removeUploads = async (publicIds) => {
  const results = await Promise.allSettled(
    publicIds.map((publicId) => deleteFromCloudinary(publicId)),
  );
  results
    .filter((result) => result.status === "rejected")
    .forEach((result) =>
      console.error("Failed to clean up venue photo", result.reason),
    );
};

const findOwnedVenue = async (ownerId, venueId) => {
  const venue = await Venue.where({
    id: Number(venueId),
    ownerId,
    deletedAt: null,
  }).first();
  if (!venue) throw new AppError("Venue not found", 404);
  return venue;
};

const futureBookingsForVenue = async (ownerId, venueId) => {
  const bookings = await getOwnerBookings(ownerId);
  return bookings.filter(
    (booking) =>
      booking.venueId === venueId &&
      isActiveBooking(booking) &&
      isFutureBooking(booking),
  );
};

const bookingOverlaps = (booking, weekday, startTime, endTime, date) => {
  if (date && dateString(booking.date) !== date) return false;
  if (weekday !== undefined && weekdayForDate(dateString(booking.date)) !== weekday)
    return false;
  return intervalsOverlap(
    timeMinutes(booking.startTime),
    timeMinutes(booking.endTime),
    timeMinutes(startTime),
    timeMinutes(endTime),
  );
};

const assertNoBookingConflict = (bookings) => {
  if (bookings.length) {
    throw new AppError(
      "Schedule conflicts with an active future booking",
      409,
      "SLOT_HAS_BOOKINGS",
    );
  }
};

const toPublicOwnerVenue = (venue) => {
  const { bookings, reviews, ...data } = venue;
  const confirmed = bookings.filter((booking) => booking.status === "confirmed");
  const activeReviews = reviews.filter((review) => !review.deletedAt);
  return {
    ...data,
    bookingsCount: bookings.length,
    revenue: moneyFromCents(
      confirmed.reduce(
        (sum, booking) =>
          sum +
          (Number(booking.venueFeeCents) || Number(booking.totalPrice) * 100),
        0,
      ),
    ),
    rating: activeReviews.length
      ? Number(
          (
            activeReviews.reduce((sum, review) => sum + review.rating, 0) /
            activeReviews.length
          ).toFixed(1),
        )
      : null,
  };
};

exports.listVenues = async (req, res, next) => {
  try {
    let venues = await Venue.where({
      ownerId: req.user.id,
      deletedAt: null,
    })
      .include("bookings")
      .include("reviews")
      .all();

    venues = venues.map(toPublicOwnerVenue);
    const approvalState = req.query.approvalState || req.query.status;
    if (approvalState) {
      venues = venues.filter((venue) => venue.status === approvalState);
    }
    if (req.query.publishState) {
      const active = req.query.publishState === "active";
      venues = venues.filter((venue) => venue.isActive === active);
    } else if (req.query.isActive !== undefined) {
      venues = venues.filter(
        (venue) => venue.isActive === (req.query.isActive === "true"),
      );
    }
    if (req.query.search) {
      const needle = String(req.query.search).toLocaleLowerCase();
      venues = venues.filter((venue) =>
        [
          venue.name,
          venue.description,
          venue.city,
          venue.neighborhood,
          venue.streetAddress,
          venue.sportCategory,
        ]
          .some((value) => String(value || "").toLocaleLowerCase().includes(needle)),
      );
    }

    const { page, limit } = pagination(req.query);
    sortItems(
      venues,
      req.query.sort,
      [
        "name",
        "createdAt",
        "updatedAt",
        "hourlyPrice",
        "status",
        "isActive",
        "bookingsCount",
        "revenue",
        "rating",
      ],
      "-createdAt",
    );
    const { items, meta } = pageItems(venues, page, limit);
    return sendSuccess(
      res,
      { data: { venues: items } },
      "venues retrieved",
      200,
      meta,
    );
  } catch (error) {
    return next(error);
  }
};

exports.createVenue = async (req, res, next) => {
  const photos = photosFromRequest(req);
  if (!photos.length) {
    return next(new AppError("At least one venue photo is required", 400));
  }
  if (!photos.every(validPhoto)) {
    return next(
      new AppError("Photos must be valid JPEG, PNG, or WebP images", 400),
    );
  }

  const uploadedIds = [];
  try {
    for (const photo of photos) {
      const upload = await uploadToCloudinary(photo.buffer, "venues");
      uploadedIds.push(upload.public_id);
    }

    const {
      name,
      description,
      sportCategory,
      pitchSize,
      surface,
      hourlyPrice,
      bookingDuration,
      city,
      neighborhood,
      streetAddress,
      contactPhone,
      latitude,
      longitude,
      facilities,
      openingTime,
      closingTime,
      paymentRecipient,
      paymentRecipientName,
    } = req.body;
    const venue = await Venue.include("photos").create({
      ownerId: req.user.id,
      name,
      description,
      sportCategory,
      pitchSize,
      surface,
      hourlyPrice,
      bookingDuration,
      city,
      neighborhood,
      streetAddress,
      contactPhone,
      latitude,
      longitude,
      facilities,
      openingTime,
      closingTime,
      paymentRecipient,
      paymentRecipientName,
      status: "pending",
      photos: (relation) =>
        relation.create(
          uploadedIds.map((publicId) => ({
            imageUrl: getOptimizedImageUrl(publicId),
            publicId,
          })),
        ),
    });
    return sendSuccess(res, { data: { venue } }, "venue submitted for approval", 201);
  } catch (error) {
    await removeUploads(uploadedIds);
    return next(error);
  }
};

exports.updateVenue = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.id);
    const updates = { ...req.body };
    const latitude = Object.hasOwn(updates, "latitude")
      ? updates.latitude
      : venue.latitude;
    const longitude = Object.hasOwn(updates, "longitude")
      ? updates.longitude
      : venue.longitude;
    if ((latitude === null) !== (longitude === null)) {
      return next(
        new AppError("Latitude and longitude must be updated together", 400),
      );
    }
    if (
      (updates.openingTime || venue.openingTime) ===
      (updates.closingTime || venue.closingTime)
    ) {
      return next(new AppError("Opening and closing times must differ", 400));
    }
    const trustFields = [
      "city",
      "neighborhood",
      "streetAddress",
      "latitude",
      "longitude",
      "contactPhone",
      "paymentRecipient",
      "paymentRecipientName",
    ];
    const requiresReview = trustFields.some(
      (field) =>
        Object.hasOwn(updates, field) && updates[field] !== venue[field],
    );
    if (venue.status === "approved" && requiresReview) {
      updates.status = "pending";
      updates.rejectionReason = null;
    }
    const updated = await Venue.whereUnique({ id: venue.id }).update(updates);
    return sendSuccess(res, { data: { venue: updated } }, "venue updated");
  } catch (error) {
    return next(error);
  }
};

exports.deleteVenue = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.id);
    const bookings = await getOwnerBookings(req.user.id);
    const activeBookings = bookings.filter(
      (booking) => booking.venueId === venue.id && isActiveBooking(booking),
    );
    if (activeBookings.length) {
      return next(
        new AppError("Venue has active bookings and cannot be deleted", 409),
      );
    }
    await Venue.whereUnique({ id: venue.id }).update({
      deletedAt: new Date(),
      isActive: false,
    });
    return sendSuccess(res, null, "venue deleted", 204);
  } catch (error) {
    return next(error);
  }
};

exports.listSlots = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.venueId);
    const slots = await VenueSlot.where({ venueId: venue.id }).all();
    return sendSuccess(res, { data: { slots } }, "slots retrieved");
  } catch (error) {
    return next(error);
  }
};

exports.createSlot = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.venueId);
    const { weekday, startTime, endTime, priceOverride, isActive = true } =
      req.body;
    const existing = await VenueSlot.where({
      venueId: venue.id,
      weekday: Number(weekday),
    }).all();
    if (
      existing.some((slot) =>
        intervalsOverlap(
          timeMinutes(startTime),
          timeMinutes(endTime),
          timeMinutes(slot.startTime),
          timeMinutes(slot.endTime),
        ),
      )
    ) {
      return next(new AppError("Weekly slots cannot overlap", 409));
    }
    if (isActive) {
      const bookings = await futureBookingsForVenue(req.user.id, venue.id);
      assertNoBookingConflict(
        bookings.filter((booking) =>
          bookingOverlaps(booking, Number(weekday), startTime, endTime),
        ),
      );
    }
    const slot = await VenueSlot.create({
      venueId: venue.id,
      weekday: Number(weekday),
      startTime,
      endTime,
      priceOverride: priceOverride === undefined ? null : Number(priceOverride),
      isActive,
    });
    return sendSuccess(res, { data: { slot } }, "slot created", 201);
  } catch (error) {
    return next(error);
  }
};

exports.updateSlot = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.venueId);
    const slot = await VenueSlot.where({
      id: Number(req.params.id),
      venueId: venue.id,
    }).first();
    if (!slot) return next(new AppError("Slot not found", 404));

    const updated = { ...slot, ...req.body };
    const startTime = updated.startTime;
    const endTime = updated.endTime;
    const weekday = Number(updated.weekday);
    if (
      timeMinutes(startTime) === null ||
      timeMinutes(endTime) === null ||
      timeMinutes(endTime) <= timeMinutes(startTime)
    ) {
      return next(new AppError("Slot end time must be after start time", 400));
    }
    const siblings = await VenueSlot.where({
      venueId: venue.id,
      weekday,
    }).all();
    if (
      siblings.some(
        (other) =>
          other.id !== slot.id &&
          intervalsOverlap(
            timeMinutes(startTime),
            timeMinutes(endTime),
            timeMinutes(other.startTime),
            timeMinutes(other.endTime),
          ),
      )
    ) {
      return next(new AppError("Weekly slots cannot overlap", 409));
    }

    const bookings = await futureBookingsForVenue(req.user.id, venue.id);
    const affected = bookings.filter((booking) =>
      bookingOverlaps(
        booking,
        slot.weekday,
        slot.startTime,
        slot.endTime,
      ),
    );
    if (affected.length) {
      return next(
        new AppError(
          "Schedule conflicts with an active future booking",
          409,
          "SLOT_HAS_BOOKINGS",
        ),
      );
    }

    const saved = await VenueSlot.whereUnique({ id: slot.id }).update({
      weekday,
      startTime,
      endTime,
      priceOverride:
        updated.priceOverride === undefined ? null : updated.priceOverride,
      isActive: Boolean(updated.isActive),
    });
    return sendSuccess(res, { data: { slot: saved } }, "slot updated");
  } catch (error) {
    return next(error);
  }
};

exports.deleteSlot = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.venueId);
    const slot = await VenueSlot.where({
      id: Number(req.params.id),
      venueId: venue.id,
    }).first();
    if (!slot) return next(new AppError("Slot not found", 404));
    const bookings = await futureBookingsForVenue(req.user.id, venue.id);
    assertNoBookingConflict(
      bookings.filter((booking) =>
        bookingOverlaps(
          booking,
          slot.weekday,
          slot.startTime,
          slot.endTime,
        ),
      ),
    );
    await VenueSlot.whereUnique({ id: slot.id }).delete();
    return sendSuccess(res, null, "slot removed", 204);
  } catch (error) {
    return next(error);
  }
};

exports.listBlockedSlots = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.venueId);
    const blockedSlots = await BlockedSlot.where({ venueId: venue.id }).all();
    return sendSuccess(
      res,
      { data: { blockedSlots } },
      "blocked slots retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

exports.createBlockedSlot = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.venueId);
    const date = String(req.body.date);
    if (!parseLocalDate(date)) {
      return next(new AppError("Date must use YYYY-MM-DD format", 400));
    }
    const startTime = req.body.startTime || null;
    const endTime = req.body.endTime || null;
    const bookings = await futureBookingsForVenue(req.user.id, venue.id);
    const conflicts = bookings.filter(
      (booking) =>
        dateString(booking.date) === date &&
        (!startTime ||
          intervalsOverlap(
            timeMinutes(booking.startTime),
            timeMinutes(booking.endTime),
            timeMinutes(startTime),
            timeMinutes(endTime),
          )),
    );
    assertNoBookingConflict(conflicts);

    const blockedSlot = await BlockedSlot.create({
      venueId: venue.id,
      date: parseLocalDate(date),
      startTime,
      endTime,
    });
    return sendSuccess(
      res,
      { data: { blockedSlot } },
      "date blocked",
      201,
    );
  } catch (error) {
    return next(error);
  }
};

exports.deleteBlockedSlot = async (req, res, next) => {
  try {
    const venue = await findOwnedVenue(req.user.id, req.params.venueId);
    const blockedSlot = await BlockedSlot.where({
      id: Number(req.params.blockId),
      venueId: venue.id,
    }).first();
    if (!blockedSlot) return next(new AppError("Blocked slot not found", 404));
    await BlockedSlot.whereUnique({ id: blockedSlot.id }).delete();
    return sendSuccess(res, null, "block removed", 204);
  } catch (error) {
    return next(error);
  }
};
