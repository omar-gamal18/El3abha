const { Router } = require("express");
const { protect, allowedTo } = require("../middlewares/auth.middleware");
const upload = require("../middlewares/upload.middleware");
const AppError = require("../utils/appError");
const {
  createBlockedSlot,
  createSlot,
  createVenue,
  deleteBlockedSlot,
  deleteSlot,
  deleteVenue,
  listBlockedSlots,
  listSlots,
  listVenues,
  updateSlot,
  updateVenue,
} = require("../controllers/ownerVenue.controller");
const {
  confirmBooking,
  getBooking,
  listBookings,
  rejectBooking,
} = require("../controllers/ownerBooking.controller");
const {
  getEarnings,
  getOverview,
  getPayoutAccount,
  updatePayoutAccount,
} = require("../controllers/ownerDashboard.controller");
const {
  blockId,
  createBlock,
  createOwnerVenue,
  createSlot: validateCreateSlot,
  ownerBookingsQuery,
  ownerId,
  ownerVenueId,
  ownerVenuesQuery,
  payoutUpdate,
  rejectBooking: validateRejectBooking,
  updateSlot: validateUpdateSlot,
  updateVenue: validateUpdateVenue,
} = require("../validators/owner.validator");

const router = Router();
const uploadVenuePhotos = (req, res, next) => {
  upload.fields([
    { name: "image", maxCount: 10 },
    { name: "photos", maxCount: 10 },
  ])(req, res, (error) => {
    if (error?.code === "LIMIT_FILE_SIZE") {
      return next(new AppError("Venue photo exceeds the 5 MB limit", 400));
    }
    if (error?.code?.startsWith("LIMIT_")) {
      return next(new AppError(error.message, 400));
    }
    return next(error);
  });
};

router.use(protect, allowedTo("OWNER"));

router.get("/venues", ownerVenuesQuery, listVenues);
router.post(
  "/venues",
  uploadVenuePhotos,
  createOwnerVenue,
  createVenue,
);
router.put("/venues/:id", validateUpdateVenue, updateVenue);
router.delete("/venues/:id", ownerId, deleteVenue);

router.get("/venues/:venueId/slots", ownerVenueId, listSlots);
router.post("/venues/:venueId/slots", validateCreateSlot, createSlot);
router.put("/venues/:venueId/slots/:id", validateUpdateSlot, updateSlot);
router.delete("/venues/:venueId/slots/:id", ownerVenueId, ownerId, deleteSlot);

router.get("/venues/:venueId/blocked-slots", ownerVenueId, listBlockedSlots);
router.post("/venues/:venueId/blocked-slots", createBlock, createBlockedSlot);
router.delete(
  "/venues/:venueId/blocked-slots/:blockId",
  ownerVenueId,
  blockId,
  deleteBlockedSlot,
);

router.get("/bookings", ownerBookingsQuery, listBookings);
router.get("/bookings/:id", ownerId, getBooking);
router.patch("/bookings/:id/confirm", ownerId, confirmBooking);
router.patch("/bookings/:id/reject", validateRejectBooking, rejectBooking);

router.get("/earnings", getEarnings);
router.get("/overview", getOverview);
router.get("/payout-account", getPayoutAccount);
router.put("/payout-account", payoutUpdate, updatePayoutAccount);

module.exports = router;
