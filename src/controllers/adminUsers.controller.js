const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const {
  audit,
  normalizeText,
} = require("../utils/adminApi");
const {
  pageItems,
  pagination,
  sortItems,
} = require("../utils/ownerApi");

const User = db.orm.public.User;

const userResult = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  role: user.role,
  isActive: user.isActive,
  createdAt: user.createdAt,
  ...(user.role === "OWNER"
    ? {
        ownerVerificationStatus: user.ownerVerificationStatus || "pending",
        ownerVerifiedAt: user.ownerVerifiedAt,
        ownerVerificationReason: user.ownerVerificationReason,
      }
    : {}),
});

exports.listUsers = async (req, res, next) => {
  try {
    let users = await User.all();
    const role = req.query.role || (req.path.endsWith("/owners") ? "OWNER" : null);
    if (role) users = users.filter((user) => user.role === role);
    if (req.query.status) {
      const active = req.query.status === "active";
      users = users.filter((user) => user.isActive === active);
    }
    if (req.query.verificationStatus) {
      users = users.filter(
        (user) =>
          user.role === "OWNER" &&
          (user.ownerVerificationStatus || "pending") ===
          req.query.verificationStatus,
      );
    }
    if (req.query.search) {
      const search = normalizeText(req.query.search).toLocaleLowerCase();
      users = users.filter((user) =>
        [user.name, user.email, user.phone].some((value) =>
          String(value || "").toLocaleLowerCase().includes(search),
        ),
      );
    }

    const { page, limit } = pagination(req.query);
    sortItems(
      users,
      req.query.sort || "-createdAt",
      ["name", "email", "role", "isActive", "createdAt"],
      "-createdAt",
    );
    const { items, meta } = pageItems(users, page, limit);
    return sendSuccess(
      res,
      { data: { users: items.map(userResult) } },
      "users retrieved",
      200,
      meta,
    );
  } catch (error) {
    return next(error);
  }
};

exports.setUserActive = async (req, res, next) => {
  const userId = Number(req.params.id);
  const isActive = req.body.isActive;
  if (typeof isActive !== "boolean") {
    return next(new AppError("isActive must be a boolean", 400));
  }
  if (userId === req.user.id && !isActive) {
    return next(new AppError("You cannot deactivate your own account", 400));
  }

  try {
    const current = await User.whereUnique({ id: userId }).first();
    if (!current) return next(new AppError("User not found", 404));
    if (current.isActive === isActive) {
      return sendSuccess(
        res,
        { data: { user: userResult(current) } },
        "account state unchanged",
      );
    }

    const updated = await db.transaction(async (tx) => {
      const user = await tx.orm.public.User.where({
        id: userId,
        isActive: current.isActive,
      }).update({ isActive });
      if (!user) return null;
      await audit(
        tx,
        req.user.id,
        "user",
        userId,
        isActive ? "user.activated" : "user.deactivated",
        current.isActive ? "active" : "inactive",
        isActive ? "active" : "inactive",
      );
      return user;
    });
    if (!updated) {
      return next(new AppError("Account state changed; retry", 409));
    }
    return sendSuccess(
      res,
      { data: { user: userResult(updated) } },
      "account state updated",
    );
  } catch (error) {
    return next(error);
  }
};

exports.getOwnerVerification = async (req, res, next) => {
  try {
    const owner = await User.where({
      id: Number(req.params.id),
      role: "OWNER",
    }).first();
    if (!owner) return next(new AppError("Owner not found", 404));
    return sendSuccess(
      res,
      {
        data: {
          owner: {
            id: owner.id,
            name: owner.name,
            email: owner.email,
            phone: owner.phone,
            verificationStatus: owner.ownerVerificationStatus || "pending",
            verifiedAt: owner.ownerVerifiedAt,
            rejectionReason: owner.ownerVerificationReason,
          },
        },
      },
      "owner verification retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

exports.decideOwnerVerification = async (req, res, next) => {
  const ownerId = Number(req.params.id);
  const { status } = req.body;
  const reason =
    status === "rejected" ? normalizeText(req.body.reason) || null : null;
  try {
    const owner = await User.where({
      id: ownerId,
      role: "OWNER",
    }).first();
    if (!owner) return next(new AppError("Owner not found", 404));
    const previousStatus = owner.ownerVerificationStatus || "pending";
    if (previousStatus !== "pending") {
      return next(
        new AppError("Owner verification already decided", 409, "INVALID_STATE_TRANSITION"),
      );
    }
    if (status === "rejected" && !reason) {
      return next(new AppError("Rejection reason is required", 400));
    }

    const updated = await db.transaction(async (tx) => {
      const result = await tx.orm.public.User.where({
        id: ownerId,
        role: "OWNER",
        ownerVerificationStatus: owner.ownerVerificationStatus,
      }).update({
        ownerVerificationStatus: status,
        ownerVerifiedAt: new Date(),
        ownerVerifiedById: req.user.id,
        ownerVerificationReason: reason,
      });
      if (!result) return null;
      await audit(
        tx,
        req.user.id,
        "owner",
        ownerId,
        `owner.verification.${status}`,
        previousStatus,
        status,
        reason,
      );
      return result;
    });
    if (!updated) {
      return next(
        new AppError("Owner verification changed; retry", 409, "INVALID_STATE_TRANSITION"),
      );
    }
    return sendSuccess(
      res,
      { data: { owner: userResult(updated) } },
      `owner ${status}`,
    );
  } catch (error) {
    return next(error);
  }
};
