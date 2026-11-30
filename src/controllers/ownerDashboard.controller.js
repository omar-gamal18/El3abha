const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const {
  bookingAmounts,
  cairoDate,
  dateString,
  getOwnerBookings,
  getOwnerVenues,
  isActiveBooking,
  isFutureBooking,
  moneyFromCents,
  ownerBookingResponse,
} = require("../utils/ownerApi");

const PayoutAccount = db.orm.public.PayoutAccount;

const buildOwnerAnalytics = async (ownerId, now = new Date()) => {
  const [venues, bookings] = await Promise.all([
    getOwnerVenues(ownerId),
    getOwnerBookings(ownerId),
  ]);
  const confirmed = bookings.filter((booking) => booking.status === "confirmed");
  const pending = bookings.filter((booking) => booking.status === "pending");
  const rejected = bookings.filter((booking) => booking.status === "rejected");
  const sum = (rows) =>
    moneyFromCents(
      rows.reduce(
        (total, booking) =>
          total +
          (Number(booking.venueFeeCents) || Number(booking.totalPrice) * 100),
        0,
      ),
    );

  const dailyTrend = [];
  const today = new Date(`${cairoDate(now)}T00:00:00.000Z`);
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() - offset);
    const day = date.toISOString().slice(0, 10);
    const dailyBookings = bookings.filter(
      (booking) => dateString(booking.date) === day,
    );
    dailyTrend.push({
      date: day,
      confirmedAmount: sum(
        dailyBookings.filter((booking) => booking.status === "confirmed"),
      ),
      pendingAmount: sum(
        dailyBookings.filter((booking) => booking.status === "pending"),
      ),
      rejectedAmount: sum(
        dailyBookings.filter((booking) => booking.status === "rejected"),
      ),
      currency: "EGP",
    });
  }

  const recentTransactions = [...bookings]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 10)
    .map((booking) => ({
      id: booking.id,
      venueId: booking.venueId,
      venueName: booking.venue.name,
      playerName: booking.player.name,
      date: dateString(booking.date),
      status: booking.status,
      amount: bookingAmounts(booking).venueFee,
      currency: "EGP",
      createdAt: booking.createdAt,
    }));

  return {
    venues,
    bookings,
    metrics: {
      confirmedRevenue: sum(confirmed),
      pendingAmount: sum(pending),
      rejectedAmount: sum(rejected),
      totalBookings: bookings.length,
      currency: "EGP",
    },
    dailyTrend,
    recentTransactions,
  };
};

const maskedAccount = (account) => {
  if (!account) return null;
  const { accountReference, ...display } = account;
  return {
    ...display,
    accountReference: `****${accountReference.slice(-4)}`,
  };
};

exports.getEarnings = async (req, res, next) => {
  try {
    const [report, account] = await Promise.all([
      buildOwnerAnalytics(req.user.id),
      PayoutAccount.where({ ownerId: req.user.id }).first(),
    ]);
    return sendSuccess(
      res,
      {
        data: {
          metrics: report.metrics,
          revenueTrend: report.dailyTrend,
          recentTransactions: report.recentTransactions,
          payoutAccount: maskedAccount(account),
        },
      },
      "earnings retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

exports.getPayoutAccount = async (req, res, next) => {
  try {
    const account = await PayoutAccount.where({
      ownerId: req.user.id,
    }).first();
    return sendSuccess(
      res,
      { data: { payoutAccount: maskedAccount(account) } },
      "payout account retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

exports.updatePayoutAccount = async (req, res, next) => {
  try {
    const account = await PayoutAccount.upsert({
      conflictOn: ["ownerId"],
      create: {
        ownerId: req.user.id,
        provider: req.body.provider.trim(),
        displayName: req.body.displayName.trim(),
        accountReference: req.body.accountReference.trim(),
      },
      update: {
        provider: req.body.provider.trim(),
        displayName: req.body.displayName.trim(),
        accountReference: req.body.accountReference.trim(),
      },
    });
    return sendSuccess(
      res,
      { data: { payoutAccount: maskedAccount(account) } },
      "payout account updated",
    );
  } catch (error) {
    return next(error);
  }
};

exports.getOverview = async (req, res, next) => {
  try {
    const now = new Date();
    const report = await buildOwnerAnalytics(req.user.id, now);
    const today = cairoDate(now);
    const todayBookings = report.bookings.filter(
      (booking) => dateString(booking.date) === today,
    );
    const upcomingBookings = report.bookings
      .filter(
        (booking) =>
          isActiveBooking(booking) && isFutureBooking(booking, now),
      )
      .sort(
        (a, b) =>
          dateString(a.date).localeCompare(dateString(b.date)) ||
          a.startTime.localeCompare(b.startTime),
      )
      .slice(0, 5);

    return sendSuccess(
      res,
      {
        data: {
          metrics: {
            venuesCount: report.venues.length,
            confirmedBookings: report.bookings.filter(
              (booking) => booking.status === "confirmed",
            ).length,
            pendingReviews: report.bookings.filter(
              (booking) => booking.status === "pending",
            ).length,
            confirmedRevenue: report.metrics.confirmedRevenue,
            currency: "EGP",
          },
          earningsTrend: report.dailyTrend,
          today: {
            bookings: todayBookings.map((booking) =>
              ownerBookingResponse(booking),
            ),
            pendingReviews: todayBookings
              .filter((booking) => booking.status === "pending")
              .map((booking) => ownerBookingResponse(booking)),
          },
          upcomingBookings: upcomingBookings.map((booking) =>
            ownerBookingResponse(booking),
          ),
        },
      },
      "owner overview retrieved",
    );
  } catch (error) {
    return next(error);
  }
};
