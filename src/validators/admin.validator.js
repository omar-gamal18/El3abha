const { body, param, query } = require("express-validator");
const validate = require("../middlewares/validateErrors.middleware");

const id = param("id").isInt({ min: 1 }).withMessage("Invalid ID");
const dateFilter = (field) =>
  query(field)
    .optional()
    .custom((value) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T00:00:00.000Z`);
      return date.toISOString().slice(0, 10) === value;
    })
    .withMessage(`${field} must use YYYY-MM-DD format`);
const dateRange = query("_dateRange")
  .custom((_, { req }) =>
    !req.query.from ||
    !req.query.to ||
    String(req.query.from) <= String(req.query.to),
  )
  .withMessage("from must be on or before to");
const pagination = [
  query("page").optional().isInt({ min: 1 }),
  query("limit").optional().isInt({ min: 1, max: 50 }),
];
const sortFields = (fields) =>
  query("sort")
    .optional()
    .custom((value) =>
      String(value)
        .split(",")
        .every((field) => fields.includes(field.replace(/^-/, ""))),
    )
    .withMessage("Invalid sort field");

const userList = [
  query("search").optional().trim().isLength({ max: 100 }),
  query("role").optional().isIn(["PLAYER", "OWNER", "ADMIN"]),
  query("status").optional().isIn(["active", "inactive"]),
  query("verificationStatus")
    .optional()
    .isIn(["pending", "approved", "rejected"]),
  sortFields(["name", "email", "role", "isActive", "createdAt"]),
  ...pagination,
  validate,
];

const setActive = [
  id,
  body("isActive").isBoolean().toBoolean(),
  validate,
];

const ownerVerification = [
  id,
  body().custom((_, { req }) =>
    Object.keys(req.body).every((key) => ["status", "reason"].includes(key)),
  ),
  body("status").isIn(["approved", "rejected"]),
  body("reason").optional().trim().isLength({ max: 500 }),
  validate,
];

const venueList = [
  query("search").optional().trim().isLength({ max: 100 }),
  query("status")
    .optional()
    .isIn(["pending", "approved", "rejected"]),
  query("approvalState")
    .optional()
    .isIn(["pending", "approved", "rejected"]),
  query("sport").optional().trim().isLength({ max: 80 }),
  query("city").optional().trim().isLength({ max: 80 }),
  dateFilter("from"),
  dateFilter("to"),
  dateRange,
  sortFields([
    "name",
    "city",
    "sportCategory",
    "status",
    "createdAt",
    "updatedAt",
  ]),
  ...pagination,
  validate,
];

const rejectVenue = [
  id,
  body().custom((_, { req }) => {
    const reason = req.body.reason || req.body.rejectionReason;
    return typeof reason === "string" && reason.trim().length >= 5 &&
      reason.trim().length <= 500;
  }).withMessage("Rejection reason must be 5-500 characters"),
  body("reason").optional().trim().isLength({ min: 5, max: 500 }),
  body("rejectionReason").optional().trim().isLength({ min: 5, max: 500 }),
  validate,
];

const bookingList = [
  query("search").optional().trim().isLength({ max: 100 }),
  query("state")
    .optional()
    .isIn([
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
    ]),
  query("status")
    .optional()
    .isIn([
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
    ]),
  query("venueId").optional().isInt({ min: 1 }),
  dateFilter("from"),
  dateFilter("to"),
  dateRange,
  sortFields([
    "date",
    "createdAt",
    "status",
    "totalPrice",
    "venue.name",
    "player.name",
  ]),
  ...pagination,
  validate,
];

const rejectBooking = [
  id,
  body("rejectionReason").trim().isLength({ min: 5, max: 500 }),
  validate,
];

const cancelBooking = [
  id,
  body("reason").optional().trim().isLength({ max: 500 }),
  validate,
];

const categoryList = [
  query("status").optional().isIn(["active", "inactive"]),
  query("search").optional().trim().isLength({ max: 80 }),
  sortFields(["name", "createdAt", "updatedAt", "isActive"]),
  ...pagination,
  validate,
];

const categoryCreate = [
  body("name").trim().isLength({ min: 2, max: 80 }),
  body("description").optional().trim().isLength({ max: 500 }),
  validate,
];

const categoryUpdate = [
  id,
  body().custom((_, { req }) =>
    Object.keys(req.body).every((key) => ["name", "description"].includes(key)),
  ),
  body("name").trim().isLength({ min: 2, max: 80 }),
  body("description").optional().trim().isLength({ max: 500 }),
  validate,
];

const complaintList = [
  query("status").optional().isIn(["open", "in_progress", "resolved"]),
  query("category").optional().trim().isLength({ max: 80 }),
  dateFilter("from"),
  dateFilter("to"),
  dateRange,
  sortFields(["createdAt", "status", "category"]),
  ...pagination,
  validate,
];

const resolveComplaint = [
  id,
  body("status").equals("resolved").withMessage("status must be resolved"),
  body("resolution").trim().isLength({ min: 3, max: 2000 }),
  validate,
];

const activityList = [
  query("action").optional().trim().isLength({ max: 100 }),
  dateFilter("from"),
  dateFilter("to"),
  dateRange,
  sortFields(["createdAt", "action"]),
  ...pagination,
  validate,
];

const reports = [dateFilter("from"), dateFilter("to"), dateRange, validate];

module.exports = {
  activityList,
  bookingList,
  cancelBooking,
  categoryCreate,
  categoryList,
  categoryUpdate,
  complaintList,
  id,
  ownerVerification,
  rejectBooking,
  rejectVenue,
  reports,
  resolveComplaint,
  setActive,
  userList,
  venueList,
};
