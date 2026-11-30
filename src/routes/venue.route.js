const { Router } = require("express");

const {
  getAllVenues,
  getVenue,
  getAllVenuesAdmin,
  pauseVenue,
  resumeVenue,
  getMyVenues,
  deleteVenue,
  createVenue,
  getVenueReviews,
} = require("../controllers/venue.controller");

const {
  createVenueValidator,
  publicReviewQuery,
  publicVenueQuery,
  venueIdValidator,
} = require("../validators/venu.validator");

const {
  protect,
  optionalProtect,
  allowedTo,
} = require("../middlewares/auth.middleware");
const upload = require("../middlewares/upload.middleware");
const adminVenues = require("../controllers/adminVenue.controller");
const adminValidate = require("../validators/admin.validator");
const adminOperations = require("../controllers/adminOperations.controller");

const router = Router();

router.get("/", publicVenueQuery, getAllVenues);
router.get("/categories", adminOperations.listPublicCategories);
router.get("/:id/reviews", venueIdValidator, publicReviewQuery, getVenueReviews);

router.get("/my", protect, allowedTo("OWNER"), getMyVenues);
router.get("/admin/all", protect, allowedTo("ADMIN"), getAllVenuesAdmin);

router.get("/:id", optionalProtect, venueIdValidator, getVenue);

router.use(protect);

router.post(
  "/",
  allowedTo("OWNER"),
  upload.single("image"),
  createVenueValidator,
  createVenue,
);

router.patch(
  "/:id/pause",
  allowedTo("OWNER"),
  venueIdValidator,
  pauseVenue,
);
router.patch(
  "/:id/resume",
  allowedTo("OWNER"),
  venueIdValidator,
  resumeVenue,
);
router.delete(
  "/:id",
  allowedTo("OWNER"),
  venueIdValidator,
  deleteVenue,
);

router.use(allowedTo("ADMIN"));

router.patch(
  "/:id/approve",
  venueIdValidator,
  adminValidate.id,
  adminVenues.approveVenue,
);
router.patch(
  "/:id/reject",
  adminValidate.rejectVenue,
  adminVenues.rejectVenue,
);

module.exports = router;
