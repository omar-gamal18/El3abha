const { Router } = require("express");

const {
  signup,
  login,
  forgotPassword,
  verifyPassResetCode,
  resetPassword,
  logout,
  refresh,
} = require("../controllers/auth.controller");

const {
  registerValidator,
  loginValidator,
  forgotPasswordValidator,
  verifyResetCodeValidator,
  resetPasswordValidator,
} = require("../validators/auth.validator");

const { protect } = require("../middlewares/auth.middleware");
const userController = require("../controllers/user.controller");
const userValidator = require("../validators/user.validator");

const router = Router();

router.post("/signup", registerValidator, signup);
router.post("/register", registerValidator, signup);
router.post("/login", loginValidator, login);

router.post("/forgotPassword", forgotPasswordValidator, forgotPassword);
router.post("/verifyResetCode", verifyResetCodeValidator, verifyPassResetCode);
router.post("/resetPassword", resetPasswordValidator, resetPassword);

router.post("/refresh", refresh);
router.post("/logout", protect, logout);
router.get("/me", protect, userController.getMe);
router.patch("/me", protect, userValidator.updateMe, userController.updateMe);
router.patch(
  "/change-password",
  protect,
  userValidator.changePassword,
  userController.changePassword,
);

module.exports = router;
