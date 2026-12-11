const { randomBytes } = require("node:crypto");

process.env.JWT_ACCESS_SECRET = randomBytes(32).toString("hex");
process.env.CSRF_SIGNING_SECRET = randomBytes(32).toString("hex");
