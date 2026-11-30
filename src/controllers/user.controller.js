const bcrypt = require("bcryptjs");
const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");

const User = db.orm.public.User;

const profileResponse = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  role: user.role,
  isActive: user.isActive,
  createdAt: user.createdAt,
});

exports.getMe = (req, res) =>
  sendSuccess(
    res,
    { data: { user: profileResponse(req.user) } },
    "profile retrieved",
  );

exports.updateMe = async (req, res, next) => {
  const allowedFields = new Set(["name", "email", "phone"]);
  if (Object.keys(req.body).some((field) => !allowedFields.has(field))) {
    return next(new AppError("Unsupported profile field", 400));
  }

  const updates = {};
  if (Object.hasOwn(req.body, "name")) updates.name = req.body.name;
  if (Object.hasOwn(req.body, "email")) updates.email = req.body.email;
  if (Object.hasOwn(req.body, "phone")) updates.phone = req.body.phone;
  if (!Object.keys(updates).length) {
    return next(
      new AppError("Provide at least one profile field to update", 400),
    );
  }

  try {
    if (updates.email && updates.email !== req.user.email) {
      const existing = await User.where({ email: updates.email }).first();
      if (existing) return next(new AppError("Email already exists", 409));
    }
    const updated = await User.whereUnique({ id: req.user.id }).update(updates);
    return sendSuccess(
      res,
      { data: { user: profileResponse(updated) } },
      "profile updated",
    );
  } catch (error) {
    return next(error);
  }
};

exports.changePassword = async (req, res, next) => {
  try {
    const valid = await bcrypt.compare(
      req.body.currentPassword,
      req.user.password,
    );
    if (!valid) return next(new AppError("Current password is incorrect", 401));

    await User.whereUnique({ id: req.user.id }).update({
      password: await bcrypt.hash(req.body.password, 12),
      passwordResetCode: null,
      passwordResetToken: null,
      passwordResetExpires: null,
      passwordResetVerified: false,
    });
    return sendSuccess(res, null, "password changed");
  } catch (error) {
    return next(error);
  }
};
