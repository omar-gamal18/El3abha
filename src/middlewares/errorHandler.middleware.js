const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const requestedStatus = err.statusCode || err.status || 500;

  const statusCode =
    Number.isInteger(requestedStatus) &&
    requestedStatus >= 400 &&
    requestedStatus <= 599
      ? requestedStatus
      : 500;

  const isDevelopment = process.env.NODE_ENV === "development";

  const message =
    statusCode >= 500 && !isDevelopment
      ? "Internal Server Error"
      : err.message || "Request failed";
  const defaultCodes = {
    400: "VALIDATION_ERROR",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    429: "RATE_LIMITED",
    500: "INTERNAL_SERVER_ERROR",
  };

  const response = {
    success: false,
    error: {
      message,
      code: err.code || defaultCodes[statusCode] || "REQUEST_FAILED",
      details: null,
    },
  };

  if (statusCode >= 500) {
    console.error(err);
  } else {
    console.warn(
      `${req.method} ${req.originalUrl} - ${statusCode} - ${message}`,
    );
  }

  return res.status(statusCode).json(response);
};

module.exports = errorHandler;
