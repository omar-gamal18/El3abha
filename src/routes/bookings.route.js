const { Router } = require("express");

const { protect, allowedTo } = require("../middlewares/auth.middleware");
const upload = require("../middlewares/upload.middleware");

const {
  getVenueSlots,
  createBooking,
  submitBookingReceipt,
  getMyBookings,
  getBookingById,
  getVenueBookings,
  updateBookingStatus,
} = require("../controllers/bookings.controller");
const { ownerId } = require("../validators/owner.validator");

const router = Router();

router.get("/venues/:id/slots", protect, getVenueSlots);
router.get("/venues/:id/availability", getVenueSlots);

router.post(
  "/bookings",
  protect,
  allowedTo("PLAYER"),
  upload.single("receipt"),
  createBooking,
);

router.post(
  "/bookings/:id/receipt",
  protect,
  allowedTo("PLAYER"),
  ownerId,
  upload.single("receipt"),
  submitBookingReceipt,
);

router.get("/bookings/my", protect, allowedTo("PLAYER"), getMyBookings);

router.get(
  "/bookings/:id",
  protect,
  allowedTo("PLAYER", "OWNER", "ADMIN"),
  ownerId,
  getBookingById,
);

router.get(
  "/bookings/venue/:venueId",
  protect,
  allowedTo("OWNER"),
  getVenueBookings,
);

router.patch(
  "/bookings/:id/status",
  protect,
  allowedTo("OWNER"),
  updateBookingStatus,
);

module.exports = router;
