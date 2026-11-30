const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const { audit, normalizeText } = require("../utils/adminApi");
const {
  cairoLocalDateString,
  pageItems,
  pagination,
  sortItems,
} = require("../utils/ownerApi");

const Venue = db.orm.public.Venue;
const publicVenueFields = (venue) => {
  const {
    paymentRecipient,
    paymentRecipientName,
    ...publicVenue
  } = venue;
  return publicVenue;
};

const filterVenues = (venues, query) => {
  let result = venues;
  const status = query.approvalState || query.status;
  if (status) result = result.filter((venue) => venue.status === status);
  if (query.sport) {
    result = result.filter((venue) => venue.sportCategory === query.sport);
  }
  if (query.city) {
    const city = normalizeText(query.city).toLocaleLowerCase();
    result = result.filter((venue) => venue.city.toLocaleLowerCase() === city);
  }
  if (query.from) {
    result = result.filter(
      (venue) =>
        cairoLocalDateString(venue.createdAt) >=
        String(query.from).slice(0, 10),
    );
  }
  if (query.to) {
    result = result.filter(
      (venue) =>
        cairoLocalDateString(venue.createdAt) <=
        String(query.to).slice(0, 10),
    );
  }
  if (query.search) {
    const needle = normalizeText(query.search).toLocaleLowerCase();
    result = result.filter((venue) =>
      [venue.name, venue.city, venue.neighborhood, venue.sportCategory]
        .some((value) => String(value || "").toLocaleLowerCase().includes(needle)),
    );
  }
  return result;
};

exports.listVenues = async (req, res, next) => {
  try {
    const venues = filterVenues(
      await Venue.where({ deletedAt: null }).all(),
      req.query,
    );
    const { page, limit } = pagination(req.query);
    sortItems(
      venues,
      req.query.sort || "-createdAt",
      [
        "name",
        "city",
        "sportCategory",
        "status",
        "createdAt",
        "updatedAt",
      ],
      "-createdAt",
    );
    const { items, meta } = pageItems(venues, page, limit);
    return sendSuccess(
      res,
      { data: { venues: items.map(publicVenueFields) } },
      "venue queue retrieved",
      200,
      meta,
    );
  } catch (error) {
    return next(error);
  }
};

exports.getVenue = async (req, res, next) => {
  try {
    const venue = await Venue.where({ id: Number(req.params.id) })
      .include("photos")
      .include("owner")
      .first();
    if (!venue || venue.deletedAt) {
      return next(new AppError("Venue not found", 404));
    }

    const { owner, photos, ...venueFields } = venue;
    return sendSuccess(
      res,
      {
        data: {
          venue: {
            ...publicVenueFields(venueFields),
            photos: photos.map(({ id, imageUrl }) => ({ id, imageUrl })),
            owner: {
              id: owner.id,
              name: owner.name,
              email: owner.email,
              phone: owner.phone,
            },
            checklist: {
              hasName: Boolean(venue.name),
              hasDescription: Boolean(venue.description),
              hasLocation: Boolean(
                venue.city && venue.neighborhood && venue.streetAddress,
              ),
              hasContact: Boolean(venue.contactPhone),
              hasPhoto: photos.length > 0,
            },
          },
        },
      },
      "venue detail retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

const decideVenue = async (req, res, next, status) => {
  const id = Number(req.params.id);
  const reason =
    status === "rejected"
      ? normalizeText(req.body.reason || req.body.rejectionReason)
      : null;
  if (status === "rejected" && !reason) {
    return next(new AppError("Rejection reason is required", 400));
  }
  try {
    const venue = await Venue.where({ id, deletedAt: null }).first();
    if (!venue) return next(new AppError("Venue not found", 404));
    if (venue.status !== "pending") {
      return next(
        new AppError(
          "Only pending venues can be decided",
          409,
          "INVALID_STATE_TRANSITION",
        ),
      );
    }

    const updated = await db.transaction(async (tx) => {
      const result = await tx.orm.public.Venue.where({
        id,
        status: "pending",
        deletedAt: null,
      }).update({
        status,
        rejectionReason: reason,
        reviewedById: req.user.id,
        reviewedAt: new Date(),
      });
      if (!result) return null;
      await audit(
        tx,
        req.user.id,
        "venue",
        id,
        `venue.${status}`,
        "pending",
        status,
        reason,
      );
      return result;
    });
    if (!updated) {
      return next(
        new AppError(
          "Venue state changed; retry",
          409,
          "INVALID_STATE_TRANSITION",
        ),
      );
    }
    return sendSuccess(
      res,
      { data: { venue: publicVenueFields(updated) } },
      `venue ${status}`,
    );
  } catch (error) {
    return next(error);
  }
};

exports.approveVenue = (req, res, next) =>
  decideVenue(req, res, next, "approved");

exports.rejectVenue = (req, res, next) =>
  decideVenue(req, res, next, "rejected");
