// Unified Serverless Postback Router for TakaReward Pro
// Consolidates all offerwall & survey S2S postbacks into 1 Vercel Serverless Function
// File Location in GitHub Repo: api/postback.js
// Preserves all existing Postback URLs via vercel.json rewrites (zero dashboard changes needed)

const notikHandler = require("../lib/postbacks/notik");
const pubscaleHandler = require("../lib/postbacks/pubscale");
const offerzyHandler = require("../lib/postbacks/offerzy");
const cointoHandler = require("../lib/postbacks/cointo");
const gaintwallHandler = require("../lib/postbacks/gaintwall");
const timewallHandler = require("../lib/postbacks/timewall");
const offerwallHandler = require("../lib/postbacks/offerwall");
const cpxHandler = require("../lib/postbacks/cpx");
const ayetHandler = require("../lib/postbacks/ayet");
const pixylabsHandler = require("../lib/postbacks/pixylabs");

const ROUTES = {
  notik: { handler: notikHandler, originalPath: "/api/notik-postback" },
  pubscale: { handler: pubscaleHandler, originalPath: "/api/pubscale-postback" },
  offerzy: { handler: offerzyHandler, originalPath: "/api/offerzy-postback" },
  cointo: { handler: cointoHandler, originalPath: "/api/cointo-postback" },
  gaintwall: { handler: gaintwallHandler, originalPath: "/api/gaintwall-postback" },
  timewall: { handler: timewallHandler, originalPath: "/api/timewall" },
  offerwall: { handler: offerwallHandler, originalPath: "/api/offerwall" },
  cpx: { handler: cpxHandler, originalPath: "/api/cpx-postback" },
  ayet: { handler: ayetHandler, originalPath: "/api/ayet-postback" },
  pixylabs: { handler: pixylabsHandler, originalPath: "/api/pixylabs-postback" }
};

// Reconstruct original pre-rewrite URL so full-URL HMAC verifiers (e.g. NoTik, ayeT-Studios) match 100%
function reconstructOriginalUrl(rawUrl, originalPath) {
  const urlStr = String(rawUrl || "");
  const qIdx = urlStr.indexOf("?");
  if (qIdx === -1) return originalPath;

  const rawQuery = urlStr.slice(qIdx + 1);
  // Remove only the injected `net=...` query param while preserving exact encoding & key order of all other params
  const filteredParts = rawQuery.split("&").filter((part) => {
    if (!part) return false;
    const eq = part.indexOf("=");
    const key = eq === -1 ? part : part.slice(0, eq);
    return key.toLowerCase() !== "net";
  });

  return filteredParts.length > 0 ? `${originalPath}?${filteredParts.join("&")}` : originalPath;
}

const unifiedPostbackHandler = async (req, res) => {
  const rawNet = (req.query && req.query.net) || "";
  const net = String(rawNet).trim().toLowerCase();

  if (!net) {
    return res.status(200).send("OK - TakaReward Pro Unified Postback Router Active (" + Object.keys(ROUTES).join(", ") + ")");
  }

  const route = ROUTES[net];
  if (!route) {
    return res.status(404).send("ERROR: Unknown postback network");
  }

  // Strip internal `net` param from query & restore original pre-rewrite path in req.url
  const cleanQuery = { ...(req.query || {}) };
  delete cleanQuery.net;

  const proxiedReq = Object.create(req);
  Object.defineProperty(proxiedReq, "query", { value: cleanQuery, enumerable: true, configurable: true });
  Object.defineProperty(proxiedReq, "url", {
    value: reconstructOriginalUrl(req.url, route.originalPath),
    enumerable: true,
    configurable: true
  });

  return route.handler(proxiedReq, res);
};

module.exports = unifiedPostbackHandler;
module.exports.handler = unifiedPostbackHandler;
module.exports._reconstructOriginalUrl = reconstructOriginalUrl;
