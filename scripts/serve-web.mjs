import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const host = process.env.MEMORI_WEB_HOST ?? "127.0.0.1";
const portText = process.env.MEMORI_WEB_PORT ?? "4173";
const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1"]);

if (!loopbackHosts.has(host)) {
  process.stderr.write("web failed: host must be an exact loopback host\n");
  process.exit(2);
}
if (!/^[0-9]{1,5}$/.test(portText)) {
  process.stderr.write("web failed: port must be an explicit integer\n");
  process.exit(2);
}
const port = Number(portText);
if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
  process.stderr.write("web failed: port is outside the valid range\n");
  process.exit(2);
}

function configuredLoopbackDaemonUrl(value) {
  if (value === undefined || value === "") return undefined;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (
    parsed.protocol !== "http:" ||
    !loopbackHosts.has(hostname) ||
    parsed.port === "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  )
    return undefined;
  return parsed.href.slice(0, -1);
}

const configuredDaemonUrl = configuredLoopbackDaemonUrl(
  process.env.MEMORI_WEB_DAEMON_URL,
);
if (process.env.MEMORI_WEB_DAEMON_URL !== undefined && configuredDaemonUrl === undefined) {
  process.stderr.write(
    "web failed: MEMORI_WEB_DAEMON_URL must be an exact HTTP loopback URL with an explicit port\n",
  );
  process.exit(2);
}
const runtimeConfig = Buffer.from(
  JSON.stringify({ daemonUrl: configuredDaemonUrl ?? null }),
  "utf8",
);

const build = spawnSync(
  process.execPath,
  [join(repositoryRoot, "scripts/build.mjs"), "web"],
  {
    cwd: repositoryRoot,
    env: process.env,
    stdio: "inherit",
  },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const dist = join(repositoryRoot, "apps", "web", "dist");
const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/assets/index.js", ["assets/index.js", "text/javascript; charset=utf-8"]],
  ["/assets/index.css", ["assets/index.css", "text/css; charset=utf-8"]],
  ["/assets/astronaut.glb", ["assets/astronaut.glb", "model/gltf-binary"]],
  ["/assets/favicon.svg", ["assets/favicon.svg", "image/svg+xml"]],
]);
// Chromium rejects bracketed IPv6 literals in connect-src. When the listener
// is explicitly bound to ::1, expose it through localhost so the browser can
// keep a strict host-scoped CSP while the socket route remains IPv6.
const browserHost = host === "::1" ? "localhost" : host;
const expectedHost = `${browserHost}:${port}`;

const server = createServer((request, response) => {
  const fail = (status) => {
    response.writeHead(status, {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
    });
    response.end(status === 404 ? "not found\n" : "request rejected\n");
  };
  if (request.headers.host !== expectedHost) return fail(400);
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405);
  let pathname;
  try {
    const parsed = new URL(request.url ?? "", `http://${expectedHost}`);
    if (parsed.search !== "" || parsed.hash !== "") return fail(404);
    pathname = parsed.pathname;
  } catch {
    return fail(400);
  }
  if (pathname === "/runtime-config.json") {
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-length": String(runtimeConfig.byteLength),
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; " +
        "img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "content-type": "application/json; charset=utf-8",
      "cross-origin-opener-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    if (request.method === "HEAD") response.end();
    else response.end(runtimeConfig);
    return;
  }
  const asset = assets.get(pathname);
  if (asset === undefined) return fail(404);
  const [relativePath, contentType] = asset;
  let body;
  try {
    body = readFileSync(join(dist, relativePath));
  } catch {
    return fail(500);
  }
  response.writeHead(200, {
    "cache-control": "no-store",
    "content-length": String(body.byteLength),
    "content-security-policy":
      "default-src 'none'; script-src 'self'; style-src 'self'; " +
      "img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; " +
      "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "content-type": contentType,
    "cross-origin-opener-policy": "same-origin",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
  });
  if (request.method === "HEAD") response.end();
  else response.end(body);
});

server.on("error", () => {
  process.stderr.write("web failed: loopback server could not start\n");
  process.exitCode = 1;
});
server.listen(port, host, () => {
  process.stdout.write(`web listening http://${expectedHost}\n`);
});

let closing = false;
function close() {
  if (closing) return;
  closing = true;
  server.close((error) => process.exit(error === undefined ? 0 : 1));
}
process.on("SIGINT", close);
process.on("SIGTERM", close);
