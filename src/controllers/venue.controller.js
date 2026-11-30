const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const {
  expirePaymentHolds,
  intervalsOverlap,
  isActiveBooking,
  isFutureBooking,
  pageItems,
  pagination,
  parseLocalDate,
  sortItems,
  timeMinutes,
  weekdayForDate,
} = require("../utils/ownerApi");

const {
  uploadToCloudinary,
  getOptimizedImageUrl,
  deleteFromCloudinary,
} = require("../utils/cloudinary");

const Venue = db.orm.public.Venue;
const Booking = db.orm.public.Booking;
const VenueSlot = db.orm.public.VenueSlot;
const BlockedSlot = db.orm.public.BlockedSlot;
const Review = db.orm.public.Review;

const pad = (value) => String(value).padStart(2, "0");
const formatTime = (minutes) =>
  `${pad(Math.floor((minutes % 1440) / 60))}:${pad(minutes % 60)}`;

const generatedSlots = (venue) => {
  const [openHour, openMinute] = venue.openingTime.split(":").map(Number);
  const [closeHour, closeMinute] = venue.closingTime.split(":").map(Number);
  const open = openHour * 60 + openMinute;
  let close = closeHour * 60 + closeMinute;
  if (close <= open) close += 1440;

  const slots = [];
  for (
    let start = open;
    start + venue.bookingDuration <= close;
    start += venue.bookingDuration
  ) {
    slots.push({
      startTime: formatTime(start),
      endTime: formatTime(start + venue.bookingDuration),
    });
  }
  return slots;
};

const venueRating = (reviews) => {
  const active = reviews.filter((review) => !review.deletedAt);
  return {
    rating: active.length
      ? Number(
          (
            active.reduce((sum, review) => sum + review.rating, 0) /
            active.length
          ).toFixed(1),
        )
      : null,
    reviewCount: active.length,
  };
};

const hasAvailableSlot = async (venue, date) => {
  let slots = await VenueSlot.where({ venueId: venue.id }).all();
  slots = slots.length
    ? slots.filter(
        (slot) => slot.weekday === weekdayForDate(date) && slot.isActive,
      )
    : generatedSlots(venue);
  if (!slots.length) return false;

  const [bookings, blocks] = await Promise.all([
    Booking.where({ venueId: venue.id, date: parseLocalDate(date) }).all(),
    BlockedSlot.where({ venueId: venue.id, date: parseLocalDate(date) }).all(),
  ]);
  const currentBookings = await expirePaymentHolds(bookings);

  return slots.some((slot) => {
    if (!isFutureBooking({ date, startTime: slot.startTime })) return false;
    const start = timeMinutes(slot.startTime);
    const end = timeMinutes(slot.endTime);
    const booked = currentBookings.some(
      (booking) =>
        isActiveBooking(booking) &&
        intervalsOverlap(
          start,
          end,
          timeMinutes(booking.startTime),
          timeMinutes(booking.endTime),
        ),
    );
    const blocked = blocks.some(
      (block) =>
        !block.startTime ||
        intervalsOverlap(
          start,
          end,
          timeMinutes(block.startTime),
          timeMinutes(block.endTime),
        ),
    );
    return !booked && !blocked;
  });
};

const withoutPaymentRecipient = (venue) => {
  const { paymentRecipient, paymentRecipientName, ...publicVenue } = venue;
  return publicVenue;
};

const publicVenueFields = (venue) => ({
  id: venue.id,
  name: venue.name,
  sportCategory: venue.sportCategory,
  pitchSize: venue.pitchSize,
  surface: venue.surface,
  description: venue.description,
  hourlyPrice: venue.hourlyPrice,
  bookingDuration: venue.bookingDuration,
  city: venue.city,
  neighborhood: venue.neighborhood,
  streetAddress: venue.streetAddress,
  contactPhone: venue.contactPhone,
  latitude: venue.latitude,
  longitude: venue.longitude,
  facilities: venue.facilities,
  openingTime: venue.openingTime,
  closingTime: venue.closingTime,
  createdAt: venue.createdAt,
});

const findOwnedVenue = async (req) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id)) {
    throw new AppError("Venue ID is required", 400);
  }

  const venue = await Venue.whereUnique({ id }).first();

  if (!venue || venue.deletedAt) {
    throw new AppError("No venue found with that ID", 404);
  }

  if (venue.ownerId !== req.user.id && req.user.role !== "ADMIN") {
    throw new AppError("You are not authorized to perform this action", 403);
  }

  return venue;
};

exports.createVenue = async (req, res, next) => {
  let publicId;

  try {
    const result = await uploadToCloudinary(req.file.buffer, "venues");
    publicId = result.public_id;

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
      photos: (photos) =>
        photos.create([{ imageUrl: getOptimizedImageUrl(publicId), publicId }]),
    });

    return sendSuccess(
      res,
      { data: { venue } },
      "venue submitted for approval",
      201,
    );
  } catch (error) {
    if (publicId) {
      await deleteFromCloudinary(publicId).catch(console.error);
    }
    next(error);
  }
};

exports.getAllVenues = async (req, res, next) => {
  try {
    let venues = await Venue.where({
      status: "approved",
      isActive: true,
      deletedAt: null,
    })
      .include("photos")
      .include("reviews")
      .all();

    venues = venues.map((venue) => ({
      ...publicVenueFields(venue),
      ...venueRating(venue.reviews),
      representativePhoto: venue.photos[0]?.imageUrl || null,
    }));

    const search = String(req.query.search || req.query.q || "")
      .trim()
      .toLocaleLowerCase();
    const location = String(req.query.location || "")
      .trim()
      .toLocaleLowerCase();
    if (search) {
      venues = venues.filter((venue) =>
        [venue.name, venue.description, venue.city, venue.neighborhood, venue.sportCategory]
          .some((value) => String(value || "").toLocaleLowerCase().includes(search)),
      );
    }
    if (req.query.city) {
      const city = String(req.query.city).trim().toLocaleLowerCase();
      venues = venues.filter(
        (venue) => venue.city.toLocaleLowerCase() === city,
      );
    }
    if (location) {
      venues = venues.filter((venue) =>
        [venue.city, venue.neighborhood, venue.streetAddress]
          .some((value) => String(value || "").toLocaleLowerCase().includes(location)),
      );
    }
    if (req.query.sport) {
      venues = venues.filter(
        (venue) => venue.sportCategory === req.query.sport,
      );
    }
    if (req.query.minPrice !== undefined) {
      venues = venues.filter(
        (venue) => venue.hourlyPrice >= Number(req.query.minPrice),
      );
    }
    if (req.query.maxPrice !== undefined) {
      venues = venues.filter(
        (venue) => venue.hourlyPrice <= Number(req.query.maxPrice),
      );
    }
    if (req.query.date) {
      const available = await Promise.all(
        venues.map((venue) => hasAvailableSlot(venue, String(req.query.date))),
      );
      venues = venues.filter((venue, index) => available[index]);
    }

    const { page, limit } = pagination(req.query);
    sortItems(
      venues,
      req.query.sort || "-createdAt",
      ["name", "city", "hourlyPrice", "rating", "createdAt"],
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

exports.getVenue = async (req, res, next) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id)) {
    return next(new AppError("Venue ID is required", 400));
  }

  const venue = await Venue.whereUnique({ id })
    .include("photos")
    .include("reviews")
    .first();

  if (!venue || venue.deletedAt) {
    return next(new AppError("No venue found with that ID", 404));
  }

  const isPublic = venue.status === "approved" && venue.isActive;
  const isOwner = req.user && venue.ownerId === req.user.id;
  const isAdmin = req.user && req.user.role === "ADMIN";

  if (!isPublic && !isOwner && !isAdmin) {
    return next(new AppError("No venue found with that ID", 404));
  }

  return sendSuccess(
    res,
    {
      data: {
        venue: {
          ...publicVenueFields(venue),
          ...venueRating(venue.reviews),
          photos: venue.photos.map(({ id: photoId, imageUrl }) => ({
            id: photoId,
            imageUrl,
          })),
        },
      },
    },
    "data retrieved successfully",
    200,
  );
};

exports.getVenueReviews = async (req, res, next) => {
  try {
    const venue = await Venue.where({
      id: Number(req.params.id),
      status: "approved",
      isActive: true,
      deletedAt: null,
    }).first();
    if (!venue) return next(new AppError("Venue not found", 404));

    const reviews = (await Review.where({ venueId: venue.id })
      .include("player")
      .all())
      .filter((review) => !review.deletedAt);
    const { page, limit } = pagination(req.query);
    sortItems(reviews, req.query.sort || "-createdAt", ["createdAt", "rating"], "-createdAt");
    const { items, meta } = pageItems(reviews, page, limit);
    return sendSuccess(
      res,
      {
        data: {
          reviews: items.map((review) => ({
            id: review.id,
            rating: review.rating,
            comment: review.comment,
            createdAt: review.createdAt,
            player: {
              id: review.player.id,
              name: review.player.name,
            },
          })),
          ...venueRating(reviews),
        },
      },
      "reviews retrieved",
      200,
      meta,
    );
  } catch (error) {
    return next(error);
  }
};

exports.getMyVenues = async (req, res, next) => {
  const venues = await Venue.where({
    ownerId: req.user.id,
    deletedAt: null,
  }).all();
  return sendSuccess(
    res,
    { results: venues.length, data: { venues } },
    "data retrieved successfully",
    200,
  );
};

exports.pauseVenue = async (req, res, next) => {
  const venue = await findOwnedVenue(req);

  const pausedVenue = await Venue.whereUnique({ id: venue.id }).update({
    isActive: false,
  });

  if (!venue || venue.deletedAt) {
    return next(new AppError("No venue found with that ID", 404));
  }

  return sendSuccess(
    res,
    { data: { venue: pausedVenue } },
    "Venue paused",
    200,
  );
};

exports.resumeVenue = async (req, res, next) => {
  const venue = await findOwnedVenue(req);

  const resumedVenue = await Venue.whereUnique({ id: venue.id }).update({
    isActive: true,
  });

  if (!venue) {
    return next(new AppError("No venue found with that ID", 404));
  }

  return sendSuccess(
    res,
    { data: { venue: resumedVenue } },
    "Venue resumed",
    200,
  );
};

exports.deleteVenue = async (req, res, next) => {
  const venue = await findOwnedVenue(req);
  const bookings = await expirePaymentHolds(
    await Booking.where({ venueId: venue.id }).all(),
  );
  if (bookings.some((booking) => isActiveBooking(booking))) {
    return next(
      new AppError("Venue has active bookings and cannot be deleted", 409),
    );
  }

  await Venue.whereUnique({ id: venue.id }).update({
    deletedAt: new Date(),
    isActive: false,
  });
  return sendSuccess(res, null, "", 204);
};

exports.getAllVenuesAdmin = async (req, res, next) => {
  const venues = await Venue.where({ deletedAt: null }).all();

  return sendSuccess(
    res,
    {
      results: venues.length,
      data: { venues: venues.map(withoutPaymentRecipient) },
    },
    "data retrieved successfully",
    200,
  );
};

exports.approveVenue = async (req, res, next) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id)) {
    return next(new AppError("Venue ID is required", 400));
  }

  const venue = await Venue.whereUnique({ id }).update({
    status: "approved",
  });

  if (!venue) {
    return next(new AppError("No venue found with that ID", 404));
  }

  return sendSuccess(
    res,
    {
      data: {
        venue: {
          ...publicVenueFields(venue),
          ...(isPublic || isOwner || isAdmin
            ? {
                ...venueRating(venue.reviews),
                photos: venue.photos.map(({ id: photoId, imageUrl }) => ({
                  id: photoId,
                  imageUrl,
                })),
              }
            : {}),
        },
      },
    },
    "Venue approved ",
    200,
  );
};

exports.rejectVenue = async (req, res, next) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id)) {
    return next(new AppError("Venue ID is required", 400));
  }

  const venue = await Venue.whereUnique({ id }).update({
    status: "rejected",
    rejectionReason: req.body.rejectionReason,
  });

  if (!venue) {
    return next(new AppError("No venue found with that ID", 404));
  }

  return sendSuccess(
    res,
    { data: { venue: withoutPaymentRecipient(venue) } },
    "Venue rejected",
    200,
  );
};
