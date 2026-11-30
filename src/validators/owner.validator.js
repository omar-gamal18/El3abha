const { body, param, query } = require("express-validator");
const validate = require("../middlewares/validateErrors.middleware");
const { createVenueValidator } = require("./venu.validator");
const db = require("../prismaClient");

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const bookingStates = [
  "pending",
  "PENDING_REVIEW",
  "pending_payment",
  "PENDING_PAYMENT",
  "confirmed",
  "CONFIRMED",
  "rejected",
  "REJECTED",
  "cancelled",
  "CANCELLED",
  "expired",
  "EXPIRED",
];

const ownerVenueId = param("venueId")
  .isInt({ min: 1 })
  .withMessage("Invalid venue ID");
const ownerId = param("id").isInt({ min: 1 }).withMessage("Invalid ID");
const blockId = param("blockId")
  .isInt({ min: 1 })
  .withMessage("Invalid block ID");

const ownerVenuesQuery = [
  query("search").optional().trim().isLength({ max: 100 }),
  query("status")
    .optional()
    .isIn(["pending", "approved", "rejected"])
    .withMessage("Invalid approval state"),
  query("isActive")
    .optional()
    .isIn(["true", "false"])
    .withMessage("Publish state must be true or false"),
  query("approvalState")
    .optional()
    .isIn(["pending", "approved", "rejected"])
    .withMessage("Invalid approval state"),
  query("publishState")
    .optional()
    .isIn(["active", "paused"])
    .withMessage("Invalid publish state"),
  query("page").optional().isInt({ min: 1 }),
  query("limit").optional().isInt({ min: 1, max: 50 }),
  query("sort")
    .optional()
    .custom((sort) =>
      String(sort)
        .split(",")
        .every((field) =>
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
          ].includes(field.replace(/^-/, "")),
        ),
    )
    .withMessage("Invalid sort field"),
  validate,
];

const ownerBookingsQuery = [
  query("status").optional().isIn(bookingStates),
  query("state").optional().isIn(bookingStates),
  query("venueId").optional().isInt({ min: 1 }),
  query("from").optional().isISO8601({ strict: true, strictSeparator: true }),
  query("to").optional().isISO8601({ strict: true, strictSeparator: true }),
  query("search").optional().trim().isLength({ max: 100 }),
  query("page").optional().isInt({ min: 1 }),
  query("limit").optional().isInt({ min: 1, max: 50 }),
  query("sort")
    .optional()
    .custom((sort) =>
      String(sort)
        .split(",")
        .every((field) =>
          ["date", "createdAt", "status", "totalPrice", "venue.name", "player.name"]
            .includes(field.replace(/^-/, "")),
        ),
    )
    .withMessage("Invalid sort field"),
  validate,
];

const createSlot = [
  ownerVenueId,
  body("weekday").isInt({ min: 0, max: 6 }),
  body("startTime").matches(timePattern),
  body("endTime")
    .matches(timePattern)
    .custom((endTime, { req }) => {
      const start = req.body.startTime;
      return (
        timePattern.test(start) &&
        Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3)) >
          Number(start.slice(0, 2)) * 60 + Number(start.slice(3))
      );
    })
    .withMessage("End time must be after start time"),
  body("priceOverride").optional({ nullable: true }).isInt({ min: 1 }),
  body("isActive").optional().isBoolean().toBoolean(),
  validate,
];

const updateSlot = [
  ownerVenueId,
  ownerId,
  body().custom((_, { req }) => Object.keys(req.body).length > 0),
  body("weekday").optional().isInt({ min: 0, max: 6 }).toInt(),
  body("startTime").optional().matches(timePattern),
  body("endTime").optional().matches(timePattern),
  body("priceOverride")
    .optional({ nullable: true })
    .isInt({ min: 1 })
    .toInt(),
  body("isActive").optional().isBoolean().toBoolean(),
  validate,
];

const createBlock = [
  ownerVenueId,
  body("date").isISO8601({ strict: true, strictSeparator: true }),
  body().custom((_, { req }) => {
    const hasStart = Boolean(req.body.startTime);
    const hasEnd = Boolean(req.body.endTime);
    if (hasStart !== hasEnd) return false;
    if (!hasStart) return true;
    if (
      !timePattern.test(req.body.startTime) ||
      !timePattern.test(req.body.endTime)
    ) {
      return false;
    }
    const toMinutes = (time) =>
      Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    return toMinutes(req.body.endTime) > toMinutes(req.body.startTime);
  }).withMessage("Provide both times for a valid time range"),
  body("startTime")
    .optional({ values: "falsy" })
    .matches(timePattern)
    .withMessage("Start time must be HH:MM"),
  body("endTime")
    .optional({ values: "falsy" })
    .matches(timePattern)
    .withMessage("End time must be HH:MM"),
  validate,
];

const updateVenue = [
  ownerId,
  body().custom((_, { req }) => {
    const editable = [
      "name",
      "description",
      "sportCategory",
      "pitchSize",
      "surface",
      "hourlyPrice",
      "bookingDuration",
      "city",
      "neighborhood",
      "streetAddress",
      "contactPhone",
      "latitude",
      "longitude",
      "facilities",
      "openingTime",
      "closingTime",
      "paymentRecipient",
      "paymentRecipientName",
    ];
    return (
      Object.keys(req.body).length > 0 &&
      Object.keys(req.body).every((field) => editable.includes(field))
    );
  })
    .withMessage("Provide editable venue fields only"),
  body("name").optional().trim().isLength({ min: 2, max: 60 }),
  body("description").optional().trim().isLength({ min: 10, max: 1000 }),
  body("sportCategory")
    .optional()
    .custom(async (value) => {
      const categories = await db.orm.public.SportCategoryRecord.where({
        isActive: true,
      }).all();
      const allowed = categories.length
        ? categories.map((category) => category.slug)
        : ["football", "padel", "basketball", "tennis", "squash", "volleyball"];
      if (!allowed.includes(String(value).trim().toLocaleLowerCase())) {
        throw new Error("Sport category is not active");
      }
      return true;
    }),
  body("pitchSize")
    .optional()
    .isIn([
      "five_a_side",
      "six_a_side",
      "seven_a_side",
      "nine_a_side",
      "eleven_a_side",
    ]),
  body("surface")
    .optional()
    .isIn(["artificial_turf", "natural_grass", "indoor", "concrete"]),
  body("hourlyPrice").optional().isInt({ min: 1, max: 100000 }).toInt(),
  body("bookingDuration")
    .optional()
    .isInt({ min: 30, max: 240 })
    .bail()
    .custom((value) => Number(value) % 30 === 0)
    .toInt(),
  body("city").optional().trim().isLength({ min: 2, max: 50 }),
  body("neighborhood").optional().trim().isLength({ min: 2, max: 50 }),
  body("streetAddress").optional().trim().isLength({ min: 5, max: 150 }),
  body("contactPhone")
    .optional()
    .isMobilePhone("ar-EG")
    .withMessage("Contact phone must be a valid Egyptian mobile number"),
  body("latitude")
    .optional()
    .isFloat({ min: -90, max: 90 })
    .toFloat(),
  body("longitude")
    .optional()
    .isFloat({ min: -180, max: 180 })
    .toFloat(),
  body("facilities").optional().isArray(),
  body("facilities.*")
    .optional()
    .isIn([
      "floodlights",
      "parking",
      "changing_rooms",
      "showers",
      "water",
      "ball_included",
    ]),
  body("openingTime")
    .optional()
    .matches(timePattern),
  body("closingTime")
    .optional()
    .matches(timePattern),
  body("paymentRecipient").optional().isLength({ min: 3, max: 100 }),
  body("paymentRecipientName").optional().isLength({ min: 2, max: 100 }),
  validate,
];

const payoutUpdate = [
  body("provider").trim().notEmpty().isLength({ max: 80 }),
  body("displayName").trim().notEmpty().isLength({ max: 100 }),
  body("accountReference").trim().isLength({ min: 5, max: 255 }),
  validate,
];

const createOwnerVenue = [
  body().custom((_, { req }) => {
    const allowed = [
      "name",
      "description",
      "sportCategory",
      "pitchSize",
      "surface",
      "hourlyPrice",
      "bookingDuration",
      "city",
      "neighborhood",
      "streetAddress",
      "contactPhone",
      "latitude",
      "longitude",
      "facilities",
      "openingTime",
      "closingTime",
      "paymentRecipient",
      "paymentRecipientName",
    ];
    return Object.keys(req.body).every((field) => allowed.includes(field));
  }).withMessage(
    "Owner, approval state, and rejection fields cannot be set by the client",
  ),
  ...createVenueValidator.slice(0, -1),
  body("paymentRecipient").optional().trim().isLength({ min: 3, max: 100 }),
  body("paymentRecipientName").optional().trim().isLength({ min: 2, max: 100 }),
  validate,
];

const rejectBooking = [
  ownerId,
  body("rejectionReason")
    .trim()
    .isLength({ min: 5, max: 500 })
    .withMessage("Rejection reason must be 5-500 characters"),
  validate,
];

module.exports = {
  blockId,
  createBlock,
  createOwnerVenue,
  createSlot,
  ownerBookingsQuery,
  ownerId,
  ownerVenueId,
  ownerVenuesQuery,
  payoutUpdate,
  rejectBooking,
  updateSlot,
  updateVenue,
};
