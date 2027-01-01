// Окружение сайта.
const fs = require("node:fs");
const path = require("node:path");

function parse(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (value !== "") out[key] = value;
  }
  return out;
}

const siteDir = path.resolve(__dirname, "..");
const botRoot = path.resolve(siteDir, "..");
for (const file of [path.join(siteDir, ".env"), path.join(botRoot, ".env")]) {
  for (const [key, value] of Object.entries(parse(file))) {
    if (key === "NODE_ENV") continue;
    if (process.env[key] === undefined || process.env[key] === "") process.env[key] = value;
  }
}
module.exports = { siteDir, botRoot };
