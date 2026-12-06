// Local design preview: the e2e stub backend (fixture data only, nothing real) on 127.0.0.1:4070 and the frontend in development mode on 127.0.0.1:3170.
// For building and reviewing screens; never used in production. Stops both on exit.
import { spawn } from "node:child_process";
process.chdir(new URL("..", import.meta.url).pathname); // run from frontend/ whatever the caller's directory
const STUB = process.env.PREVIEW_STUB_PORT ?? "4070", WEB = process.env.PREVIEW_WEB_PORT ?? "3170";
const stub = spawn(process.execPath, ["e2e/stubBackend.mjs"], { stdio: "inherit", env: { ...process.env, STUB_PORT: STUB } });
const web = spawn("npx", ["next", "dev", "-p", WEB, "-H", "127.0.0.1"], { stdio: "inherit", env: { ...process.env, TWINS_PUBLIC_ORIGIN: `http://127.0.0.1:${WEB}`, TWINS_API_BASE_URL: `http://127.0.0.1:${STUB}`, TWINS_COOKIE_MODE: "dev", TWINS_ALLOW_INSECURE_COOKIES: "true", TWINS_ENABLE_DESIGN_GALLERY: "true", TWINS_TRUST_PROXY_HEADER: "x-forwarded-for", TWINS_UI_DEFAULT: process.env.TWINS_UI_DEFAULT ?? "terminal" } }); // the design preview opens the new interface by default
const stop = () => { stub.kill(); web.kill(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
web.on("exit", stop); stub.on("exit", stop);
