// Запуск сайта.
const { spawn } = require("node:child_process");
require("./load-env.cjs");

const host = process.env.SITE_HOST || "127.0.0.1";
const port = process.env.SITE_PORT || "3100";
const next = require.resolve("next/dist/bin/next");

const child = spawn(process.execPath, [next, "start", "-H", host, "-p", port, ...process.argv.slice(2)], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
