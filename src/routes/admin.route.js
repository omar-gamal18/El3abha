const { Router } = require("express");
const { protect, allowedTo } = require("../middlewares/auth.middleware");
const users = require("../controllers/adminUsers.controller");
const venues = require("../controllers/adminVenue.controller");
const bookings = require("../controllers/adminBooking.controller");
const operations = require("../controllers/adminOperations.controller");
const reports = require("../controllers/adminReports.controller");
const validate = require("../validators/admin.validator");

const router = Router();

router.use(protect, allowedTo("ADMIN"));

router.get("/overview", reports.getOverview);

router.get("/users", validate.userList, users.listUsers);
router.get("/owners", validate.userList, users.listUsers);
router.patch("/users/:id/active", validate.setActive, users.setUserActive);
router.get(
  "/owners/:id/verification",
  validate.id,
  users.getOwnerVerification,
);
router.patch(
  "/owners/:id/verification",
  validate.ownerVerification,
  users.decideOwnerVerification,
);

router.get("/venues/approvals", validate.venueList, venues.listVenues);
router.get("/venues", validate.venueList, venues.listVenues);
router.get("/venues/:id", validate.id, venues.getVenue);
router.patch("/venues/:id/approve", validate.id, venues.approveVenue);
router.patch(
  "/venues/:id/reject",
  validate.rejectVenue,
  venues.rejectVenue,
);

router.get("/bookings", validate.bookingList, bookings.listBookings);
router.get("/bookings/:id", validate.id, bookings.getBooking);
router.patch(
  "/bookings/:id/reject",
  validate.rejectBooking,
  bookings.rejectBooking,
);
router.patch(
  "/bookings/:id/cancel",
  validate.cancelBooking,
  bookings.cancelBooking,
);

router.get("/categories", validate.categoryList, operations.listCategories);
router.post(
  "/categories",
  validate.categoryCreate,
  operations.createCategory,
);
router.put(
  "/categories/:id",
  validate.categoryUpdate,
  operations.updateCategory,
);
router.patch(
  "/categories/:id",
  validate.categoryUpdate,
  operations.updateCategory,
);
router.delete(
  "/categories/:id",
  validate.id,
  operations.retireCategory,
);

router.get("/complaints", validate.complaintList, operations.listComplaints);
router.get("/complaints/:id", validate.id, operations.getComplaint);
router.patch(
  "/complaints/:id/resolve",
  validate.resolveComplaint,
  operations.resolveComplaint,
);

router.get("/settings", operations.getSettings);
router.put("/settings", operations.updateSettings);
router.get("/activity", validate.activityList, operations.listActivity);
router.get("/reports/download.csv", validate.reports, reports.downloadReports);
router.get("/reports", validate.reports, reports.getReports);

module.exports = router;
