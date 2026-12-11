// Loaded only by the isolated demo launcher. Reject remote network traffic,
// including accidental model / SMTP calls. Local PostgreSQL and Next IPC remain available.
const net = require("node:net");
const allowed = (host) =>
  !host || ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host);
const original = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const values = Array.isArray(args[0]) ? args[0] : args;
  const o = values[0];
  const host =
    typeof o === "object"
      ? o?.host
      : typeof values[1] === "string"
        ? values[1]
        : undefined;
  if (!allowed(host))
    throw new Error("DEMO_NETWORK_BLOCKED: external connections are disabled");
  return original.apply(this, args);
};
const fetchOriginal = globalThis.fetch;
globalThis.fetch = function (input, init) {
  const url = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
  );
  if (!allowed(url.hostname))
    return Promise.reject(new Error("DEMO_NETWORK_BLOCKED"));
  return fetchOriginal(input, init);
};
