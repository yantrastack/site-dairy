const fs = require("node:fs");
const path = require("node:path");

/** The two files from the Firebase console (EAS builds get their paths from file variables). Null when missing: the app then builds and runs without Firebase. */
const find = (env, name) => [process.env[env], `./${name}`].find((f) => f && fs.existsSync(path.resolve(__dirname, f))) ?? null;
module.exports = { ios: find("GOOGLE_SERVICE_INFO_PLIST", "GoogleService-Info.plist"), android: find("GOOGLE_SERVICES_JSON", "google-services.json") };
