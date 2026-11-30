const AppError = require("../utils/appError");
const { sendSuccess } = require("../utils/apiResponse");
const db = require("../prismaClient");
const {
  audit,
  ensureDefaultCategories,
  inDateRange,
  normalizeText,
} = require("../utils/adminApi");
const {
  pageItems,
  pagination,
  sortItems,
} = require("../utils/ownerApi");

const Category = db.orm.public.SportCategoryRecord;
const Complaint = db.orm.public.Complaint;
const PlatformSetting = db.orm.public.PlatformSetting;
const booleanSettingKeys = [
  "notifications.emailEnabled",
  "notifications.bookingUpdatesEnabled",
  "notifications.adminAlertsEnabled",
];
const supportedSettingKeys = new Set([
  "serviceFee",
  "bookingHoldMinutes",
  ...booleanSettingKeys,
]);

const getSettings = async () => {
  const rows = await PlatformSetting.all();
  const values = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
  const serviceFee = values.serviceFee || process.env.SERVICE_FEE || "0.00";
  const holdMinutes = Number(
    values.bookingHoldMinutes || process.env.BOOKING_HOLD_MINUTES || 15,
  );
  if (
    normalizeServiceFee(serviceFee) === null ||
    !Number.isInteger(holdMinutes) ||
    holdMinutes < 1 ||
    holdMinutes > 1440
  ) {
    throw new AppError("Configured booking policy is invalid", 500);
  }
  return {
    general: { timeZone: "Africa/Cairo" },
    bookingPolicies: {
      serviceFee: normalizeServiceFee(serviceFee),
      bookingHoldMinutes: holdMinutes,
    },
    notifications: Object.fromEntries(
      booleanSettingKeys.map((key) => [
        key.split(".")[1],
        values[key] === undefined ? false : values[key] === "true",
      ]),
    ),
    administratorAccess: { selfDeactivationAllowed: false },
  };
};

const normalizeServiceFee = (value) => {
  const text = String(value);
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const normalized = `${whole}.${fraction.padEnd(2, "0")}`;
  if (Number(whole) * 100 + Number(fraction.padEnd(2, "0")) > 2147483647) {
    return null;
  }
  return normalized;
};

exports.listCategories = async (req, res, next) => {
  try {
    await ensureDefaultCategories();
    let categories = await Category.all();
    if (req.query.status === "active") {
      categories = categories.filter((category) => category.isActive);
    } else if (req.query.status === "inactive") {
      categories = categories.filter((category) => !category.isActive);
    }
    if (req.query.search) {
      const needle = normalizeText(req.query.search).toLocaleLowerCase();
      categories = categories.filter((category) =>
        category.name.toLocaleLowerCase().includes(needle),
      );
    }
    const { page, limit } = pagination(req.query);
    sortItems(
      categories,
      req.query.sort || "name",
      ["name", "createdAt", "updatedAt", "isActive"],
      "name",
    );
    const { items, meta } = pageItems(categories, page, limit);
    return sendSuccess(
      res,
      { data: { categories: items } },
      "categories retrieved",
      200,
      meta,
    );
  } catch (error) {
    return next(error);
  }
};

exports.listPublicCategories = async (req, res, next) => {
  try {
    await ensureDefaultCategories();
    const categories = await Category.where({ isActive: true }).all();
    categories.sort((left, right) => left.name.localeCompare(right.name));
    return sendSuccess(
      res,
      {
        data: {
          categories: categories.map(({ id, slug, name, description }) => ({
            id,
            slug,
            name,
            description,
          })),
        },
      },
      "categories retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

exports.createCategory = async (req, res, next) => {
  const name = normalizeText(req.body.name);
  const normalizedName = name.toLocaleLowerCase();
  try {
    await ensureDefaultCategories();
    const existing = await Category.where({ normalizedName }).first();
    if (existing) return next(new AppError("Category already exists", 409));
    const created = await db.transaction(async (tx) => {
      const category = await tx.orm.public.SportCategoryRecord.create({
        slug: normalizedName,
        name,
        normalizedName,
        description: normalizeText(req.body.description) || null,
        isActive: true,
      });
      await audit(
        tx,
        req.user.id,
        "sport_category",
        category.id,
        "category.created",
        null,
        category.name,
      );
      return category;
    });
    return sendSuccess(
      res,
      { data: { category: created } },
      "category created",
      201,
    );
  } catch (error) {
    return next(error);
  }
};

exports.updateCategory = async (req, res, next) => {
  const id = Number(req.params.id);
  const name = normalizeText(req.body.name);
  const normalizedName = name.toLocaleLowerCase();
  try {
    const current = await Category.whereUnique({ id }).first();
    if (!current) return next(new AppError("Category not found", 404));
    const duplicate = await Category.where({ normalizedName }).first();
    if (duplicate && duplicate.id !== id) {
      return next(new AppError("Category name already exists", 409));
    }
    const updated = await db.transaction(async (tx) => {
      const category = await tx.orm.public.SportCategoryRecord.whereUnique({
        id,
      }).update({
        name,
        normalizedName,
        description: Object.hasOwn(req.body, "description")
          ? normalizeText(req.body.description) || null
          : current.description,
      });
      await audit(
        tx,
        req.user.id,
        "sport_category",
        id,
        "category.updated",
        current.name,
        name,
      );
      return category;
    });
    return sendSuccess(
      res,
      { data: { category: updated } },
      "category updated",
    );
  } catch (error) {
    return next(error);
  }
};

exports.retireCategory = async (req, res, next) => {
  const id = Number(req.params.id);
  try {
    const current = await Category.whereUnique({ id }).first();
    if (!current) return next(new AppError("Category not found", 404));
    if (!current.isActive) {
      return sendSuccess(
        res,
        { data: { category: current } },
        "category already retired",
      );
    }
    const updated = await db.transaction(async (tx) => {
      const category = await tx.orm.public.SportCategoryRecord.whereUnique({
        id,
      }).update({ isActive: false });
      await audit(
        tx,
        req.user.id,
        "sport_category",
        id,
        "category.retired",
        "active",
        "inactive",
      );
      return category;
    });
    return sendSuccess(
      res,
      { data: { category: updated } },
      "category retired",
    );
  } catch (error) {
    return next(error);
  }
};

exports.listComplaints = async (req, res, next) => {
  try {
    let complaints = await Complaint.all();
    if (req.query.status) {
      complaints = complaints.filter(
        (complaint) => complaint.status === req.query.status,
      );
    }
    if (req.query.category) {
      complaints = complaints.filter(
        (complaint) => complaint.category === req.query.category,
      );
    }
    if (req.query.from || req.query.to) {
      complaints = complaints.filter((complaint) =>
        inDateRange(complaint.createdAt, req.query.from, req.query.to),
      );
    }
    const { page, limit } = pagination(req.query);
    sortItems(
      complaints,
      req.query.sort || "-createdAt",
      ["createdAt", "status", "category"],
      "-createdAt",
    );
    const { items, meta } = pageItems(complaints, page, limit);
    return sendSuccess(
      res,
      { data: { complaints: items } },
      "complaints retrieved",
      200,
      meta,
    );
  } catch (error) {
    return next(error);
  }
};

exports.getComplaint = async (req, res, next) => {
  try {
    const complaint = await Complaint.whereUnique({
      id: Number(req.params.id),
    }).first();
    if (!complaint) return next(new AppError("Complaint not found", 404));
    return sendSuccess(
      res,
      { data: { complaint } },
      "complaint retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

exports.resolveComplaint = async (req, res, next) => {
  const id = Number(req.params.id);
  const status = req.body.status;
  const resolution = normalizeText(req.body.resolution);
  try {
    const current = await Complaint.whereUnique({ id }).first();
    if (!current) return next(new AppError("Complaint not found", 404));
    if (current.status === "resolved") {
      return next(
        new AppError("Complaint is already resolved", 409, "INVALID_STATE_TRANSITION"),
      );
    }
    const updated = await db.transaction(async (tx) => {
      const complaint = await tx.orm.public.Complaint.where({
        id,
        status: current.status,
      }).update({
        status,
        resolution,
        resolvedById: req.user.id,
        resolvedAt: new Date(),
      });
      if (!complaint) return null;
      await audit(
        tx,
        req.user.id,
        "complaint",
        id,
        "complaint.resolved",
        current.status,
        "resolved",
        resolution,
      );
      return complaint;
    });
    if (!updated) {
      return next(
        new AppError("Complaint state changed; retry", 409, "INVALID_STATE_TRANSITION"),
      );
    }
    return sendSuccess(
      res,
      { data: { complaint: updated } },
      "complaint resolved",
    );
  } catch (error) {
    return next(error);
  }
};

exports.getSettings = async (req, res, next) => {
  try {
    return sendSuccess(
      res,
      { data: { settings: await getSettings() } },
      "settings retrieved",
    );
  } catch (error) {
    return next(error);
  }
};

exports.updateSettings = async (req, res, next) => {
  if (
    req.body.settings &&
    Object.keys(req.body).some((key) => key !== "settings")
  ) {
    return next(new AppError("Provide settings only", 400));
  }
  const settings = req.body.settings || req.body;
  const keys = Object.keys(settings);
  if (!keys.length || keys.some((key) => !supportedSettingKeys.has(key))) {
    return next(new AppError("Unsupported or empty setting update", 400));
  }

  const updates = {};
  for (const key of keys) {
    const value = settings[key];
    if (key === "serviceFee") {
      const normalized = normalizeServiceFee(value);
      if (normalized === null) {
        return next(
          new AppError("serviceFee must be a non-negative decimal with up to 2 decimal places", 400),
        );
      }
      updates[key] = normalized;
    } else if (key === "bookingHoldMinutes") {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 1 || number > 1440) {
        return next(
          new AppError("bookingHoldMinutes must be between 1 and 1440", 400),
        );
      }
      updates[key] = String(number);
    } else if (typeof value !== "boolean") {
      return next(new AppError(`${key} must be a boolean`, 400));
    } else {
      updates[key] = String(value);
    }
  }

  try {
    await db.transaction(async (tx) => {
      for (const [key, value] of Object.entries(updates)) {
        const existing = await tx.orm.public.PlatformSetting.where({
          key,
        }).first();
        const setting = await tx.orm.public.PlatformSetting.upsert({
          conflictOn: ["key"],
          create: { key, value, updatedBy: req.user.id },
          update: { value, updatedBy: req.user.id },
        });
        await audit(
          tx,
          req.user.id,
          "platform_setting",
          setting.id,
          "setting.updated",
          existing ? existing.value : null,
          value,
        );
      }
    });
    return sendSuccess(
      res,
      { data: { settings: await getSettings() } },
      "settings updated",
    );
  } catch (error) {
    return next(error);
  }
};

exports.listActivity = async (req, res, next) => {
  try {
    const { items, meta } = await require("../utils/adminApi").listAudit(
      req.query,
    );
    return sendSuccess(
      res,
      { data: { activity: items } },
      "activity retrieved",
      200,
      meta,
    );
  } catch (error) {
    return next(error);
  }
};
