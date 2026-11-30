const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const { expirePaymentHolds, isActiveBooking } = require("../utils/ownerApi");

const {
  uploadToCloudinary,
  getOptimizedImageUrl,
  deleteFromCloudinary,
} = require("../utils/cloudinary");

const Venue = db.orm.public.Venue;
const Booking = db.orm.public.Booking;

const withoutPaymentRecipient = (venue) => {
  const { paymentRecipient, paymentRecipientName, ...publicVenue } = venue;
  return publicVenue;
};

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
  const venues = await Venue.where({
    status: "approved",
    isActive: true,
    deletedAt: null,
  }).all();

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

exports.getVenue = async (req, res, next) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id)) {
    return next(new AppError("Venue ID is required", 400));
  }

  const venue = await Venue.whereUnique({ id }).first();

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
    { data: { venue: withoutPaymentRecipient(venue) } },
    "data retrieved successfully",
    200,
  );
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
    { data: { venue: withoutPaymentRecipient(venue) } },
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
