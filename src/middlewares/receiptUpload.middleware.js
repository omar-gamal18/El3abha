const multer = require("multer");

const AppError = require("../utils/appError");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    if (!["image/jpeg", "image/png", "application/pdf"].includes(file.mimetype)) {
      return callback(
        new AppError("Receipt must be a JPG, PNG, or PDF file", 400),
        false,
      );
    }
    return callback(null, true);
  },
});

module.exports = (req, res, next) => {
  upload.single("receipt")(req, res, (error) => {
    if (error?.code === "LIMIT_FILE_SIZE") {
      return next(new AppError("Receipt exceeds the 10 MB limit", 400));
    }
    if (error?.code?.startsWith("LIMIT_")) {
      return next(new AppError(error.message, 400));
    }
    return next(error);
  });
};
