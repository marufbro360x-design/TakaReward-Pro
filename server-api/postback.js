// Unified Serverless Postback Router for TakaReward Pro
// Consolidates all offerwall & survey S2S postbacks into 1 Vercel Serverless Function
// File Location in GitHub Repo: api/postback.js
// Preserves all existing Postback URLs via vercel.json rewrites (zero dashboard changes needed)
// Includes real-time Firestore Offerwall Manager Kill-Switch:
//   - If Admin turns OFF any offerwall (or Global Offerwalls) in offerwall_settings/config,
//     new credit postbacks from old/bookmarked/history tabs are blocked (0 coins credited, HTTP 200 so network won't retry-spam).
//   - Chargebacks / reversals still pass through so fraud deductions are never bypassed.

const crypto = require("crypto");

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

const FIREBASE_PROJECT_ID = "takareward-bd";
const SERVICE_ACCOUNT = {
  client_email: process.env.FIREBASE_CLIENT_EMAIL || "",
  private_key: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  project_id: FIREBASE_PROJECT_ID
};

const ROUTES = {
  notik: { handler: notikHandler, originalPath: "/api/notik-postback", settingsKey: "notik" },
  pubscale: { handler: pubscaleHandler, originalPath: "/api/pubscale-postback", settingsKey: "pubscale" },
  offerzy: { handler: offerzyHandler, originalPath: "/api/offerzy-postback", settingsKey: "offerzy" },
  cointo: { handler: cointoHandler, originalPath: "/api/cointo-postback", settingsKey: "cointo" },
  gaintwall: { handler: gaintwallHandler, originalPath: "/api/gaintwall-postback", settingsKey: "gaintwall" },
  timewall: { handler: timewallHandler, originalPath: "/api/timewall", settingsKey: "timewall" },
  offerwall: { handler: offerwallHandler, originalPath: "/api/offerwall", settingsKey: "offerwall_gg" },
  cpx: { handler: cpxHandler, originalPath: "/api/cpx-postback", settingsKey: "cpx" },
  ayet: { handler: ayetHandler, originalPath: "/api/ayet-postback", settingsKey: "ayet" },
  pixylabs: { handler: pixylabsHandler, originalPath: "/api/pixylabs-postback", settingsKey: "pixylabs" }
};

let cachedAdminToken = null;
let cachedAdminTokenExp = 0;
let cachedOfferwallSettings = null;
let cachedOfferwallSettingsTs = 0;
const OFFERWALL_SETTINGS_TTL_MS = 15 * 1000; // 15s cache so Admin OFF toggle takes effect almost instantly

async function getGoogleAdminToken() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedAdminToken && nowSec < (cachedAdminTokenExp - 120)) {
    return cachedAdminToken;
  }
  if (!SERVICE_ACCOUNT.client_email || !SERVICE_ACCOUNT.private_key) {
    return null;
  }
  const header = { alg: "RS256", typ: "JWT" };
  const claimSet = {
    iss: SERVICE_ACCOUNT.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    exp: nowSec + 3600,
    iat: nowSec
  };
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString("base64url");
  const encodedClaimSet = Buffer.from(JSON.stringify(claimSet)).toString("base64url");
  const signInput = `${encodedHeader}.${encodedClaimSet}`;
  const sign = crypto.createSign("RSA-SHA256");
  sign.update(signInput);
  const signature = sign.sign(SERVICE_ACCOUNT.private_key, "base64url");
  const jwt = `${signInput}.${signature}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:jwt-bearer",
      assertion: jwt
    })
  });
  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) return null;
  cachedAdminToken = tokenData.access_token;
  cachedAdminTokenExp = nowSec + 3600;
  return cachedAdminToken;
}

async function fetchOfferwallSettings() {
  const now = Date.now();
  if (cachedOfferwallSettings && (now - cachedOfferwallSettingsTs) < OFFERWALL_SETTINGS_TTL_MS) {
    return cachedOfferwallSettings;
  }
  try {
    const token = await getGoogleAdminToken();
    const docUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/offerwall_settings/config`;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(docUrl, { headers, signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return cachedOfferwallSettings || null;
    const doc = await res.json();
    const fields = doc && doc.fields ? doc.fields : {};

    const globalEnabled = fields.globalEnabled && typeof fields.globalEnabled.booleanValue === "boolean"
      ? fields.globalEnabled.booleanValue
      : true;

    const partners = {};
    const rawPartners = fields.partners && fields.partners.mapValue && fields.partners.mapValue.fields
      ? fields.partners.mapValue.fields
      : {};
    for (const [k, v] of Object.entries(rawPartners)) {
      const pf = v && v.mapValue && v.mapValue.fields ? v.mapValue.fields : {};
      partners[k] = {
        enabled: pf.enabled && typeof pf.enabled.booleanValue === "boolean" ? pf.enabled.booleanValue : true
      };
    }

    cachedOfferwallSettings = { globalEnabled, partners };
    cachedOfferwallSettingsTs = now;
    return cachedOfferwallSettings;
  } catch (err) {
    console.warn("[Postback Kill-Switch Notice]", err.message);
    return cachedOfferwallSettings || null;
  }
}

// Detect chargeback / reversal postbacks across all 10 networks so fraud deductions ALWAYS pass through even if the partner is OFF
function isChargebackRequest(query, body) {
  const params = { ...(body && typeof body === "object" ? body : {}), ...(query || {}) };
  const isCbFlag = String(params.is_chargeback || params.chargeback || "").toLowerCase().trim();
  if (isCbFlag === "1" || isCbFlag === "true" || isCbFlag === "yes") return true;
  // NoTik sets rewarded_txn_id on chargebacks
  if (params.rewarded_txn_id && String(params.rewarded_txn_id).trim() !== "") return true;
  const statusStr = String(params.status || params.type || params.event_type || params.action || params.state || "").toLowerCase().trim();
  if (["2", "-1", "chargeback", "reversal", "reversed", "rejected", "cancelled", "canceled", "deduct", "refund"].includes(statusStr)) {
    return true;
  }
  const numericFields = ["amount", "reward", "payout", "payout_usd", "revenue", "points", "coins", "value", "currency_amount", "virtual_currency"];
  for (const field of numericFields) {
    if (params[field] !== undefined && params[field] !== null && params[field] !== "") {
      const num = Number(params[field]);
      if (Number.isFinite(num) && num < 0) return true;
    }
  }
  return false;
}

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

  // Real-time Offerwall Manager Kill-Switch: block new rewards from disabled partners (old tabs / browser history)
  if (!isChargebackRequest(cleanQuery, req.body)) {
    const settings = await fetchOfferwallSettings();
    if (settings) {
      const globalOff = settings.globalEnabled === false;
      const partnerCfg = settings.partners && settings.partners[route.settingsKey];
      const partnerOff = partnerCfg && partnerCfg.enabled === false;
      if (globalOff || partnerOff) {
        console.log(`[Postback Blocked] Partner "${route.settingsKey}" is OFF in Admin Offerwall Manager (globalOff=${globalOff}, partnerOff=${partnerOff}).`);
        return res.status(200).send(`OK - Ignored (${route.settingsKey} offerwall is currently disabled by admin)`);
      }
    }
  }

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
