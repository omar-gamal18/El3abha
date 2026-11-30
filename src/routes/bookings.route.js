const { Router } = require("express");

const { protect, allowedTo } = require("../middlewares/auth.middleware");
const upload = require("../middlewares/upload.middleware");

const {
  getVenueSlots,
  createBooking,
  getMyBookings,
  getVenueBookings,
  updateBookingStatus,
} = require("../controllers/bookings.controller");

const router = Router();

router.get("/venues/:id/slots", protect, getVenueSlots);

router.post(
  "/bookings",
  protect,
  allowedTo("PLAYER"),
  upload.single("receipt"),
  createBooking,
);

router.get("/bookings/my", protect, allowedTo("PLAYER"), getMyBookings);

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
