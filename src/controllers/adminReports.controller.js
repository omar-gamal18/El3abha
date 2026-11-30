const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const {
  adminReport,
  listAudit,
  reportCsv,
} = require("../utils/adminApi");

const User = db.orm.public.User;
const Venue = db.orm.public.Venue;
const Booking = db.orm.public.Booking;
const Complaint = db.orm.public.Complaint;

exports.getReports = async (req, res, next) => {
  try {
    const report = await adminReport({
      from: req.query.from,
      to: req.query.to,
    });
    return sendSuccess(res, { data: { report } }, "report retrieved");
  } catch (error) {
    return next(error);
  }
};

exports.downloadReports = async (req, res, next) => {
  try {
    const report = await adminReport({
      from: req.query.from,
      to: req.query.to,
    });
    res.type("text/csv");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="admin-report.csv"',
    );
    return res.status(200).send(reportCsv(report));
  } catch (error) {
    return next(error);
  }
};

exports.getOverview = async (req, res, next) => {
  try {
    const [users, venues, bookings, complaints, report, activity] =
      await Promise.all([
        User.all(),
        Venue.where({ deletedAt: null }).all(),
        Booking.all(),
        Complaint.all(),
        adminReport(),
        listAudit({ page: 1, limit: 10, sort: "-createdAt" }),
      ]);
    const pendingVenues = venues.filter((venue) => venue.status === "pending");
    const pendingOwnerVerifications = users.filter(
      (user) =>
        user.role === "OWNER" &&
        (user.ownerVerificationStatus || "pending") === "pending",
    );
    const openComplaints = complaints.filter(
      (complaint) => complaint.status !== "resolved",
    );
    return sendSuccess(
      res,
      {
        data: {
          metrics: {
            users: users.length,
            activeVenues: venues.filter(
              (venue) => venue.status === "approved" && venue.isActive,
            ).length,
            bookings: bookings.length,
            confirmedRevenue: report.summary.confirmedRevenue,
            currency: "EGP",
          },
          bookingActivity: report.revenueByDay,
          moderationPriorities: {
            pendingVenues: pendingVenues.length,
            pendingOwnerVerifications: pendingOwnerVerifications.length,
            openComplaints: openComplaints.length,
          },
          recentActivity: activity.items,
        },
      },
      "admin overview retrieved",
    );
  } catch (error) {
    return next(error);
  }
};
