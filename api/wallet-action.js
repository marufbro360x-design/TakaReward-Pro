// Universal Serverless Secure Wallet Action Handler for TakaReward Pro
// File Location in GitHub Repo: api/wallet-action.js
// Live Endpoint: https://www.takarewardpro.com/api/wallet-action
// Handles: daily_claim, browsing_claim, apply_referral, request_withdraw
// Security: Verifies Firebase Auth ID Token (RS256 against Google official X509 certs)
// Zero hardcoded secrets — uses Vercel Environment Variables (FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY)

const crypto = require('crypto');

const FIREBASE_PROJECT_ID = "takareward-bd";
const GOOGLE_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

const SERVICE_ACCOUNT = {
  client_email: process.env.FIREBASE_CLIENT_EMAIL || "",
  private_key: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  project_id: FIREBASE_PROJECT_ID
};

// Built-in default browsing tasks reward cap (prevents fake high coin claims)
const DEFAULT_BROWSING_REWARDS = {
  ow_br_1: 500,
  ow_br_2: 500,
  mt_br_1: 500,
  mt_br_2: 500,
  mt_br_3: 500
};
const MAX_DAILY_BROWSING_CLAIMS = 20;

function getBdDateKey(tsMs) {
  // Bangladesh Standard Time (UTC+6)
  const bd = new Date(tsMs + 6 * 60 * 60 * 1000);
  return bd.toISOString().slice(0, 10);
}

let cachedCerts = null;
let cachedCertsExpiry = 0;

async function getGooglePublicCerts() {
  const now = Date.now();
  if (cachedCerts && now < cachedCertsExpiry) {
    return cachedCerts;
  }
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error("Failed to fetch Google Firebase public certificates");
  }
  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
  cachedCerts = await res.json();
  cachedCertsExpiry = now + Math.max(300, maxAgeSec - 60) * 1000;
  return cachedCerts;
}

// Cryptographically verify Firebase Auth ID Token (RS256)
async function verifyFirebaseIdToken(idToken) {
  if (!idToken || typeof idToken !== "string") {
    throw new Error("Missing authentication token");
  }
  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid token format");
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported token algorithm");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error("Invalid token audience");
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error("Invalid token issuer");
  }
  if (!payload.sub || typeof payload.sub !== "string") {
    throw new Error("Missing token subject");
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error("Session token expired — please reload and try again");
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error("Invalid token issue time");
  }

  const certs = await getGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error("Unknown signing key — please reload and try again");
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  const sigBuf = Buffer.from(sigB64, "base64url");
  const isValid = verifier.verify(cert, sigBuf);
  if (!isValid) {
    throw new Error("Invalid token signature");
  }

  return {
    uid: payload.sub,
    email: payload.email || ""
  };
}

// Generate Google Admin OAuth2 Access Token for Firestore REST API
async function getGoogleAdminToken() {
  if (!SERVICE_ACCOUNT.client_email || !SERVICE_ACCOUNT.private_key) {
    throw new Error("Missing FIREBASE_CLIENT_EMAIL or FIREBASE_PRIVATE_KEY environment variables");
  }
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claimSet = {
    iss: SERVICE_ACCOUNT.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now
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
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });

  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    throw new Error("Failed to get Google Admin Token");
  }
  return tokenData.access_token;
}

function fsBase() {
  return `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
}

function docPath(relPath) {
  return `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${relPath}`;
}

function getFieldNumber(fields, key, fallback = 0) {
  const f = fields && fields[key];
  if (!f) return fallback;
  if (f.integerValue !== undefined) return Number(f.integerValue) || fallback;
  if (f.doubleValue !== undefined) return Number(f.doubleValue) || fallback;
  return fallback;
}

function getFieldString(fields, key, fallback = "") {
  const f = fields && fields[key];
  if (!f) return fallback;
  if (f.stringValue !== undefined) return String(f.stringValue);
  return fallback;
}

function getFieldBool(fields, key, fallback = false) {
  const f = fields && fields[key];
  if (!f) return fallback;
  if (f.booleanValue !== undefined) return Boolean(f.booleanValue);
  return fallback;
}

async function getFirestoreDoc(token, relPath) {
  const res = await fetch(`${fsBase()}/${relPath}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Firestore GET ${relPath} failed (${res.status})`);
  }
  return await res.json();
}

async function queryFirestoreEq(token, collectionId, fieldPath, stringVal, limitCount = 5) {
  const res = await fetch(`${fsBase()}:runQuery`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: "EQUAL",
            value: { stringValue: String(stringVal) }
          }
        },
        limit: limitCount
      }
    })
  });
  if (!res.ok) {
    throw new Error(`Firestore query failed (${res.status})`);
  }
  const rows = await res.json();
  return rows.filter(r => r && r.document).map(r => {
    const fullName = r.document.name || "";
    const id = fullName.split("/").pop();
    return { id, fields: r.document.fields || {} };
  });
}

async function commitWrites(token, writes) {
  const res = await fetch(`${fsBase()}:commit`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ writes })
  });
  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 409 || /FAILED_PRECONDITION|ABORTED/i.test(errText)) {
      const conflictErr = new Error("Another request is being processed. Please try again in a second.");
      conflictErr.statusCode = 409;
      throw conflictErr;
    }
    throw new Error(`Firestore commit failed (${res.status}): ${errText}`);
  }
  return await res.json();
}

function getClientIp(req) {
  const fwd = req.headers && (req.headers["x-forwarded-for"] || req.headers["x-real-ip"]);
  if (fwd) return String(fwd).split(",")[0].trim();
  return "Unknown";
}

// =========================================================================

// =========================================================================
// STEP 2 ANTI-FRAUD: IP REPUTATION (VPN / PROXY / DATACENTER CHECK)
// =========================================================================
const ipReputationCache = new Map();
const IP_CACHE_TTL_MS = 10 * 60 * 1000;

function isPrivateOrLocalIp(ip) {
  if (!ip || ip === "Unknown" || ip === "::1" || ip === "127.0.0.1") return true;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return true;
  return false;
}

async function checkIpReputation(ip) {
  const cleanIp = String(ip || "").trim();
  if (isPrivateOrLocalIp(cleanIp)) {
    return { isVpn: false, country: "BD", isp: "", checked: false };
  }
  const cached = ipReputationCache.get(cleanIp);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(cleanIp)}?fields=status,countryCode,proxy,hosting,isp`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return { isVpn: false, country: "", isp: "", checked: false };
    const data = await res.json();
    if (data && data.status === "success") {
      const result = {
        isVpn: Boolean(data.proxy || data.hosting),
        country: String(data.countryCode || ""),
        isp: String(data.isp || ""),
        checked: true
      };
      ipReputationCache.set(cleanIp, { data: result, expiresAt: Date.now() + IP_CACHE_TTL_MS });
      return result;
    }
  } catch (e) {
    // Fail-open on timeout so legitimate users are never blocked by upstream hiccups
  }
  return { isVpn: false, country: "", isp: "", checked: false };
}

// =========================================================================
// ACTION 0: SECURITY CHECK (VPN / Proxy + Multi-Account Device Check)
// =========================================================================
async function handleSecurityCheck(uid, body, adminToken, clientIp) {
  const userDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User profile not found" } };
  }
  const uFields = userDoc.fields;
  const isBlocked = getFieldBool(uFields, "isBlocked") || getFieldBool(uFields, "isSuspended");
  const deviceId = getFieldString(uFields, "deviceId", "") || String(body.deviceId || "").trim();

  const [ipRep, sameDeviceDocs] = await Promise.all([
    checkIpReputation(clientIp),
    deviceId ? queryFirestoreEq(adminToken, "users", "deviceId", deviceId, 5).catch(() => []) : Promise.resolve([])
  ]);

  const otherDeviceAccounts = sameDeviceDocs.filter(d => d.id !== uid).length;
  const multiAccountFlag = otherDeviceAccounts > 0;
  const nowIso = new Date().toISOString();

  // Persist telemetry safely on users/{uid} (Admin OAuth — no firestore.rules change needed)
  try {
    await commitWrites(adminToken, [
      {
        update: {
          name: docPath(`users/${uid}`),
          fields: {
            lastIP: { stringValue: clientIp || "Unknown" },
            lastCountry: { stringValue: ipRep.country || "" },
            vpnDetected: { booleanValue: Boolean(ipRep.isVpn) },
            multiAccountFlag: { booleanValue: multiAccountFlag },
            lastSeenAt: { timestampValue: nowIso }
          }
        },
        updateMask: {
          fieldPaths: ["lastIP", "lastCountry", "vpnDetected", "multiAccountFlag", "lastSeenAt"]
        }
      }
    ]);
  } catch (e) {
    console.warn("[Security Check] Telemetry save notice:", e.message);
  }

  return {
    status: 200,
    body: {
      success: true,
      vpnBlocked: Boolean(ipRep.isVpn),
      isBlocked,
      multiAccountFlag,
      ip: clientIp,
      country: ipRep.country || "",
      isp: ipRep.isp || ""
    }
  };
}


// =========================================================================
// ACTION 0B: HARD 1-DEVICE 1-ACCOUNT + ANTI-VPN + CROSS-BROWSER REGISTRATION
// =========================================================================
const MASTER_ADMIN_EMAIL = "marufbro360x@gmail.com";

function getIpSubnet(ip) {
  const s = String(ip || "").trim();
  if (!s || s === "Unknown") return "unknown";
  if (s.includes(".")) {
    const parts = s.split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}`;
  }
  if (s.includes(":")) {
    return s.split(":").slice(0, 4).join(":");
  }
  return s;
}

async function handleRegisterUser(uid, decodedEmail, body, adminToken, clientIp) {
  // If user already exists, allow login immediately
  const existingDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (existingDoc && existingDoc.fields) {
    const isBlocked = getFieldBool(existingDoc.fields, "isBlocked") || getFieldBool(existingDoc.fields, "isSuspended");
    if (isBlocked) {
      return { status: 403, body: { success: false, blocked: true, error: "🚫 Your account has been suspended. Please contact support." } };
    }
    return { status: 200, body: { success: true, alreadyExists: true } };
  }

  const email = String(decodedEmail || body.email || "").trim().toLowerCase();
  const isMasterAdmin = email === MASTER_ADMIN_EMAIL;
  const deviceId = String(body.deviceId || "").trim().slice(0, 80);
  const hwFp = String(body.hardwareFingerprint || "").trim().slice(0, 80);
  const ipSubnet = getIpSubnet(clientIp);
  const crossBrowserKey = hwFp ? `${hwFp}_${ipSubnet}` : "";

  if (!isMasterAdmin) {
    // Layer 1: Hard Anti-VPN / Proxy / Datacenter Block on Registration
    const ipRep = await checkIpReputation(clientIp);
    if (ipRep.isVpn) {
      return {
        status: 403,
        body: {
          success: false,
          blocked: true,
          reason: "VPN_BLOCKED",
          error: "🛡️ VPN or Proxy detected! Please turn off your VPN/Proxy and use your regular internet connection to create an account."
        }
      };
    }

    // Layer 2, 3 & 4: Configurable Device Lock (currently OFF: multiple accounts allowed per device) & 24h 1-Account-Per-IP Lock
    // Uses a 24-hour rolling window so old signups on shared BD 4G CGNAT IPs (e.g. 42.0.7.x) do not permanently block new signups
    const ENFORCE_DEVICE_LOCK = false;
    const MAX_ACCOUNTS_PER_IP = 1;
    const IP_LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

    const [sameDeviceDocs, sameCrossDocs, sameIpDocs] = await Promise.all([
      (ENFORCE_DEVICE_LOCK && deviceId) ? queryFirestoreEq(adminToken, "users", "deviceId", deviceId, 3).catch(() => []) : Promise.resolve([]),
      (ENFORCE_DEVICE_LOCK && crossBrowserKey) ? queryFirestoreEq(adminToken, "users", "crossBrowserKey", crossBrowserKey, 3).catch(() => []) : Promise.resolve([]),
      (!isPrivateOrLocalIp(clientIp)) ? queryFirestoreEq(adminToken, "users", "registerIP", clientIp, 25).catch(() => []) : Promise.resolve([])
    ]);

    if (ENFORCE_DEVICE_LOCK && sameDeviceDocs.some(d => d.id !== uid)) {
      return {
        status: 403,
        body: {
          success: false,
          blocked: true,
          reason: "DUPLICATE_DEVICE",
          error: "🚫 An account already exists on this device. Multiple accounts per device are not allowed—please sign in with your existing email."
        }
      };
    }

    if (ENFORCE_DEVICE_LOCK && sameCrossDocs.some(d => d.id !== uid)) {
      return {
        status: 403,
        body: {
          success: false,
          blocked: true,
          reason: "CROSS_BROWSER_DEVICE",
          error: "🚫 New accounts cannot be created on this device using another browser or incognito mode. Please sign in to your existing account."
        }
      };
    }

    const nowMsForIp = Date.now();
    const recentSameIpCount = sameIpDocs.filter(d => {
      if (d.id === uid) return false;
      const cField = d.fields && d.fields.createdAt;
      const rawTs = cField && (cField.timestampValue || cField.stringValue);
      if (!rawTs) return false;
      const createdMs = Date.parse(rawTs);
      if (!Number.isFinite(createdMs)) return false;
      return (nowMsForIp - createdMs) < IP_LIMIT_WINDOW_MS;
    }).length;

    if (recentSameIpCount >= MAX_ACCOUNTS_PER_IP) {
      return {
        status: 403,
        body: {
          success: false,
          blocked: true,
          reason: "IP_LIMIT",
          ip: clientIp,
          error: `🚫 An account was already registered from this IP (${clientIp}) within the last 24 hours. Please try again later.`
        }
      };
    }
  }

  // Create new user document safely on server (always starts with coins: 0)
  const myCode = "TR" + Math.floor(10000 + Math.random() * 90000);
  const name = String(body.name || "User").trim().slice(0, 80);
  const _rawPhoto = String(body.photoURL || "").trim().slice(0, 500);
  const photoURL = _rawPhoto || `/assets/avatars/avatar-${crypto.randomInt(1, 9)}.webp`;
  const nowIso = new Date().toISOString();

  await commitWrites(adminToken, [
    {
      update: {
        name: docPath(`users/${uid}`),
        fields: {
          uid: { stringValue: uid },
          name: { stringValue: name },
          email: { stringValue: email },
          photoURL: { stringValue: photoURL },
          deviceId: { stringValue: deviceId },
          hardwareFingerprint: { stringValue: hwFp },
          crossBrowserKey: { stringValue: crossBrowserKey },
          registerIP: { stringValue: clientIp || "Unknown" },
          lastIP: { stringValue: clientIp || "Unknown" },
          coins: { integerValue: "0" },
          myInviteCode: { stringValue: myCode },
          referredBy: { nullValue: null },
          referredByUid: { nullValue: null },
          referralCount: { integerValue: "0" },
          completedApprovedTasks: { integerValue: "0" },
          lastDailyClaimTime: { integerValue: "0" },
          referralBonusAwarded: { booleanValue: false },
          createdAt: { timestampValue: nowIso }
        }
      },
      currentDocument: { exists: false }
    }
  ]);

  // Apply referral code if provided during signup
  let referralApplied = false;
  const rawInvite = String(body.inviteCode || "").trim();
  if (rawInvite) {
    try {
      const refRes = await handleApplyReferral(uid, { inviteCode: rawInvite, deviceId }, adminToken, clientIp);
      if (refRes && refRes.status === 200) referralApplied = true;
    } catch (e) {
      console.warn("[Register] Referral apply notice:", e.message);
    }
  }

  return {
    status: 200,
    body: {
      success: true,
      created: true,
      myInviteCode: myCode,
      referralApplied
    }
  };
}

// ACTION 1: DAILY SIGN-IN BONUS (+10,000 Coins, strict server 24h cooldown)
// =========================================================================
async function handleDailyClaim(uid, adminToken, clientIp) {
  const ipRep = await checkIpReputation(clientIp);
  if (ipRep.isVpn) {
    return { status: 403, body: { success: false, error: "🛡️ VPN or Proxy detected! Please disable VPN/Proxy to claim your daily bonus." } };
  }
  const userDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User profile not found" } };
  }
  const fields = userDoc.fields;
  if (getFieldBool(fields, "isBlocked") || getFieldBool(fields, "isSuspended")) {
    return { status: 403, body: { success: false, error: "Account is suspended" } };
  }

  const now = Date.now();
  const lastClaim = getFieldNumber(fields, "lastDailyClaimTime", 0);
  const cooldownMs = 24 * 60 * 60 * 1000;

  if (now - lastClaim < cooldownMs) {
    const remHours = Math.ceil((cooldownMs - (now - lastClaim)) / (60 * 60 * 1000));
    return {
      status: 429,
      body: {
        success: false,
        error: `You have already claimed today's bonus! You can claim again in ${remHours} hour(s).`,
        remainingHours: remHours
      }
    };
  }

  const DAILY_COINS = 10000;
  const userPrecondition = userDoc.updateTime ? { updateTime: userDoc.updateTime } : { exists: true };
  await commitWrites(adminToken, [
    {
      update: {
        name: docPath(`users/${uid}`),
        fields: {
          lastDailyClaimTime: { integerValue: String(now) }
        }
      },
      updateMask: { fieldPaths: ["lastDailyClaimTime"] },
      currentDocument: userPrecondition
    },
    {
      transform: {
        document: docPath(`users/${uid}`),
        fieldTransforms: [
          { fieldPath: "coins", increment: { integerValue: String(DAILY_COINS) } }
        ]
      }
    }
  ]);

  return {
    status: 200,
    body: {
      success: true,
      coinsAdded: DAILY_COINS,
      lastDailyClaimTime: now,
      message: "🎉 Congratulations! +10,000 Coins daily bonus has been added to your account!"
    }
  };
}

// =========================================================================
// ACTION 2: BROWSING / SURF AD CLAIM (server-verified reward + 24h per-task cooldown)
// =========================================================================
async function handleBrowsingClaim(uid, body, adminToken, clientIp) {
  const ipRep = await checkIpReputation(clientIp);
  if (ipRep.isVpn) {
    return { status: 403, body: { success: false, error: "🛡️ VPN or Proxy detected! Please disable VPN/Proxy to claim browsing tasks." } };
  }
  const rawTaskId = String(body.taskId || "").trim();
  if (!rawTaskId || rawTaskId.length > 80) {
    return { status: 400, body: { success: false, error: "Invalid browsing task ID" } };
  }
  const safeTaskId = rawTaskId.replace(/[^a-zA-Z0-9_-]/g, "_");

  const userDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User profile not found" } };
  }
  const uFields = userDoc.fields;
  if (getFieldBool(uFields, "isBlocked") || getFieldBool(uFields, "isSuspended")) {
    return { status: 403, body: { success: false, error: "Account is suspended" } };
  }

  // 1. Global 12-second anti-spam cooldown + strict daily browsing cap
  const now = Date.now();
  const lastSurf = getFieldNumber(uFields, "lastSurfClaimTime", 0);
  if (now - lastSurf < 12000) {
    return { status: 429, body: { success: false, error: "Please wait a few seconds and try again." } };
  }

  const todayKey = getBdDateKey(now);
  const storedDateKey = getFieldString(uFields, "browsingClaimDate", "");
  const countToday = storedDateKey === todayKey ? getFieldNumber(uFields, "browsingClaimCountToday", 0) : 0;
  if (countToday >= MAX_DAILY_BROWSING_CLAIMS) {
    return {
      status: 429,
      body: { success: false, error: `You have reached today's limit of ${MAX_DAILY_BROWSING_CLAIMS} browsing tasks. Please try again tomorrow.` }
    };
  }

  // 2. Per-task 24-hour server cooldown check
  const claimDocId = `br_${uid}_${safeTaskId}`;
  const prevClaim = await getFirestoreDoc(adminToken, `browsing_claims/${claimDocId}`);
  const dayMs = 24 * 60 * 60 * 1000;
  if (prevClaim && prevClaim.fields) {
    const prevTs = getFieldNumber(prevClaim.fields, "lastClaimedAt", 0);
    if (now - prevTs < dayMs) {
      return {
        status: 429,
        body: { success: false, error: "You have already completed this browsing task today. Please try again in 24 hours." }
      };
    }
  }

  // 3. Determine authoritative rewardCoins from server (never trust client reward or arbitrary fake IDs!)
  let rewardCoins = DEFAULT_BROWSING_REWARDS[rawTaskId] || 0;
  let taskTitle = String(body.taskTitle || "Browsing Task").slice(0, 120);

  if (!rewardCoins) {
    const taskDoc = await getFirestoreDoc(adminToken, `tasks/${rawTaskId}`);
    if (taskDoc && taskDoc.fields && getFieldString(taskDoc.fields, "taskType") === "browsing") {
      if (taskDoc.fields.isActive && taskDoc.fields.isActive.booleanValue === false) {
        return { status: 400, body: { success: false, error: "This browsing task is currently inactive." } };
      }
      rewardCoins = Math.min(5000, Math.max(100, getFieldNumber(taskDoc.fields, "rewardCoins", 500)));
      taskTitle = getFieldString(taskDoc.fields, "title", taskTitle);
    } else if (/^(ow_|trf_|traffic_|offerwall_|\d{3,12}$)/i.test(rawTaskId)) {
      // Allow valid live Offerwall.GG traffic IDs with strict 500 coin cap (protected by daily cap)
      rewardCoins = 500;
    } else {
      return { status: 400, body: { success: false, error: "Invalid browsing task ID." } };
    }
  }

  const rewardTaka = Number((rewardCoins / 10000).toFixed(4));
  const nowIso = new Date(now).toISOString();
  const subDocId = `br_${uid}_${safeTaskId}_${now}`;
  const userName = getFieldString(uFields, "name", "User");
  const userEmail = getFieldString(uFields, "email", "");
  const userPrecondition = userDoc.updateTime ? { updateTime: userDoc.updateTime } : { exists: true };
  const claimPrecondition = (prevClaim && prevClaim.updateTime)
    ? { updateTime: prevClaim.updateTime }
    : { exists: false };

  await commitWrites(adminToken, [
    {
      update: {
        name: docPath(`users/${uid}`),
        fields: {
          lastSurfClaimTime: { integerValue: String(now) },
          browsingClaimDate: { stringValue: todayKey },
          browsingClaimCountToday: { integerValue: String(countToday + 1) }
        }
      },
      updateMask: { fieldPaths: ["lastSurfClaimTime", "browsingClaimDate", "browsingClaimCountToday"] },
      currentDocument: userPrecondition
    },
    {
      transform: {
        document: docPath(`users/${uid}`),
        fieldTransforms: [
          { fieldPath: "coins", increment: { integerValue: String(rewardCoins) } },
          { fieldPath: "totalSurfEarnings", increment: { integerValue: String(rewardCoins) } }
        ]
      }
    },
    {
      update: {
        name: docPath(`browsing_claims/${claimDocId}`),
        fields: {
          userId: { stringValue: uid },
          taskId: { stringValue: rawTaskId },
          lastClaimedAt: { integerValue: String(now) },
          updatedAt: { timestampValue: nowIso }
        }
      },
      currentDocument: claimPrecondition
    },
    {
      update: {
        name: docPath(`submissions/${subDocId}`),
        fields: {
          taskId: { stringValue: rawTaskId },
          taskTitle: { stringValue: taskTitle },
          userId: { stringValue: uid },
          userName: { stringValue: userName },
          userEmail: { stringValue: userEmail },
          rewardCoins: { integerValue: String(rewardCoins) },
          rewardTaka: { doubleValue: rewardTaka },
          status: { stringValue: "Approved" },
          submissionType: { stringValue: "browsing" },
          userIP: { stringValue: clientIp },
          submittedTime: { stringValue: new Date(now).toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) },
          createdAt: { timestampValue: nowIso }
        }
      }
    }
  ]);

  return {
    status: 200,
    body: {
      success: true,
      coinsAdded: rewardCoins,
      lastSurfClaimTime: now
    }
  };
}

// =========================================================================
// ACTION 3: APPLY REFERRAL CODE (+30,000 signup bonus to user; referrer earns 10% lifetime commission)
// =========================================================================
async function handleApplyReferral(uid, body, adminToken, clientIp) {
  const ipRep = await checkIpReputation(clientIp);
  if (ipRep.isVpn) {
    return { status: 403, body: { success: false, error: "🛡️ Please turn off VPN/Proxy before applying a referral code." } };
  }
  let code = String(body.inviteCode || "").trim().replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (/^\d{5}$/.test(code)) code = "TR" + code;
  if (!code || code.length < 4 || code.length > 20) {
    return { status: 400, body: { success: false, error: "Please enter a valid referral code." } };
  }

  const userDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User profile not found" } };
  }
  const uFields = userDoc.fields;
  if (getFieldString(uFields, "referredBy", "")) {
    return { status: 400, body: { success: false, error: "You have already applied a referral code." } };
  }
  if (getFieldString(uFields, "myInviteCode", "").toUpperCase() === code) {
    return { status: 400, body: { success: false, error: "You cannot use your own referral code." } };
  }

  const matches = await queryFirestoreEq(adminToken, "users", "myInviteCode", code, 1);
  if (!matches.length) {
    return { status: 404, body: { success: false, error: "Referral code not found. Please check and try again." } };
  }
  const referrer = matches[0];
  if (referrer.id === uid) {
    return { status: 400, body: { success: false, error: "You cannot use your own referral code." } };
  }

  // Anti-self-referral device check: block if same deviceId already claimed a referral bonus
  const userDeviceId = getFieldString(uFields, "deviceId", "") || String(body.deviceId || "").trim();
  const refDeviceId = getFieldString(referrer.fields, "deviceId", "");
  if (userDeviceId && refDeviceId && userDeviceId === refDeviceId) {
    return { status: 403, body: { success: false, error: "You cannot apply a referral code from the same device." } };
  }

  const userPrecondition = userDoc.updateTime ? { updateTime: userDoc.updateTime } : { exists: true };
  await commitWrites(adminToken, [
    {
      update: {
        name: docPath(`users/${uid}`),
        fields: {
          referredBy: { stringValue: code },
          referredByUid: { stringValue: referrer.id }
        }
      },
      updateMask: { fieldPaths: ["referredBy", "referredByUid"] },
      currentDocument: userPrecondition
    },
    {
      transform: {
        document: docPath(`users/${uid}`),
        fieldTransforms: [
          { fieldPath: "coins", increment: { integerValue: "30000" } }
        ]
      }
    },
  ]);

  return {
    status: 200,
    body: {
      success: true,
      coinsAdded: 30000,
      referredBy: code,
      message: "🎉 Congratulations! Referral code applied and +30,000 Coins have been added to your account!"
    }
  };
}

// =========================================================================
// ACTION 4: SECURE WITHDRAWAL REQUEST (atomic server coin deduction + withdrawal record)
// =========================================================================
async function getWithdrawConfig(adminToken) {
  const defaults = {
    usdtBdtRate: 120,
    bkashFeePercent: 0,
    polygonFeeUsd: 0,
    bep20FeeUsd: 0,
    binancePayFeeUsd: 0,
    bkashMinBdt: 200,
    cryptoMinUsd: 2,
    bkashEnabled: true,
    usdtEnabled: true,
    usdcEnabled: true,
    polygonEnabled: true,
    bep20Enabled: true,
    binancePayEnabled: true,
    autoHoldChargeback: true
  };
  try {
    const doc = await getFirestoreDoc(adminToken, "withdraw_settings/config");
    if (!doc || !doc.fields) return defaults;
    const f = doc.fields;
    const num = (k, def, min, max) => {
      const v = getFieldNumber(f, k, def);
      if (!Number.isFinite(v)) return def;
      return Math.min(max, Math.max(min, v));
    };
    const boolVal = (k, def) => (f[k] && f[k].booleanValue !== undefined) ? Boolean(f[k].booleanValue) : def;
    return {
      usdtBdtRate: num("usdtBdtRate", 120, 50, 500),
      bkashFeePercent: num("bkashFeePercent", 0, 0, 50),
      polygonFeeUsd: num("polygonFeeUsd", 0, 0, 50),
      bep20FeeUsd: num("bep20FeeUsd", 0, 0, 50),
      binancePayFeeUsd: num("binancePayFeeUsd", 0, 0, 50),
      bkashMinBdt: num("bkashMinBdt", 200, 10, 50000),
      cryptoMinUsd: num("cryptoMinUsd", 2, 0.5, 500),
      bkashEnabled: boolVal("bkashEnabled", true),
      usdtEnabled: boolVal("usdtEnabled", true),
      usdcEnabled: boolVal("usdcEnabled", true),
      polygonEnabled: boolVal("polygonEnabled", true),
      bep20Enabled: boolVal("bep20Enabled", true),
      binancePayEnabled: boolVal("binancePayEnabled", true),
      autoHoldChargeback: boolVal("autoHoldChargeback", true)
    };
  } catch (_) {
    return defaults;
  }
}

async function handleRequestWithdraw(uid, body, adminToken, clientIp) {
  const method = String(body.method || "bKash").trim();
  const isCrypto = (method === "USDT" || method === "USDC");
  const network = isCrypto ? String(body.network || "BEP20").trim() : "";
  const phone = String(body.phone || "").trim();
  const contactPhone = String(body.contactPhone || (isCrypto ? "" : phone)).trim();
  const coinsToWithdraw = parseInt(body.coins, 10) || 0;
  const source = String(body.source || "web").trim();

  if (!["bKash", "Nagad", "USDT", "USDC"].includes(method)) {
    return { status: 400, body: { success: false, error: "This payout method is currently unavailable. Please use bKash, USDT, or USDC." } };
  }

  // Load authoritative Admin Payment & Withdraw Settings from Firestore
  const cfg = await getWithdrawConfig(adminToken);
  const coinsPerUsd = Math.round(cfg.usdtBdtRate * 10000);

  if (method === "bKash" && !cfg.bkashEnabled) {
    return { status: 400, body: { success: false, error: "bKash withdrawals are temporarily unavailable. Please try again later." } };
  }
  if (method === "USDT" && !cfg.usdtEnabled) {
    return { status: 400, body: { success: false, error: "USDT withdrawals are temporarily unavailable. Please use another method." } };
  }
  if (method === "USDC" && !cfg.usdcEnabled) {
    return { status: 400, body: { success: false, error: "USDC withdrawals are temporarily unavailable. Please use another method." } };
  }

  if (isCrypto) {
    if (!["BEP20", "Polygon", "Binance Pay"].includes(network)) {
      return { status: 400, body: { success: false, error: "Please select BEP20 (BSC), Polygon, or Binance Pay." } };
    }
    if ((network === "Polygon" && !cfg.polygonEnabled) ||
        (network === "BEP20" && !cfg.bep20Enabled) ||
        (network === "Binance Pay" && !cfg.binancePayEnabled)) {
      return { status: 400, body: { success: false, error: `${network} network is temporarily unavailable. Please select another network.` } };
    }
    if (network === "Binance Pay") {
      const isValidBinancePay = /^\d{6,20}$/.test(phone) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(phone);
      if (!isValidBinancePay) {
        return { status: 400, body: { success: false, error: `Please enter a valid Binance Pay ID (UID) or Binance email.` } };
      }
    } else if (!/^0x[a-fA-F0-9]{40}$/.test(phone)) {
      return { status: 400, body: { success: false, error: `Please enter a valid ${method} (${network}) wallet address (42 characters starting with 0x).` } };
    }
    const minCryptoCoins = Math.round(cfg.cryptoMinUsd * coinsPerUsd);
    if (coinsToWithdraw < minCryptoCoins || coinsToWithdraw > 500000000) {
      return { status: 400, body: { success: false, error: `Minimum crypto withdrawal is $${cfg.cryptoMinUsd.toFixed(2)} ${method} (${minCryptoCoins.toLocaleString()} Coins).` } };
    }
  } else {
    if (!/^01[3-9]\d{8}$/.test(phone)) {
      return { status: 400, body: { success: false, error: "Please enter a valid 11-digit personal mobile number (starting with 013-019)." } };
    }
    const minTaka = source === "mobile" ? Math.min(105, cfg.bkashMinBdt) : cfg.bkashMinBdt;
    const minCoins = Math.round(minTaka * 10000);
    if (coinsToWithdraw < minCoins || coinsToWithdraw > 500000000) {
      return { status: 400, body: { success: false, error: `Minimum withdrawal is ৳${minTaka} (${minCoins.toLocaleString()} Coins).` } };
    }
  }

  const userDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User profile not found" } };
  }
  const uFields = userDoc.fields;
  if (getFieldBool(uFields, "isBlocked") || getFieldBool(uFields, "isSuspended")) {
    return { status: 403, body: { success: false, error: "Your account is temporarily suspended. Please contact support." } };
  }

  const currentCoins = getFieldNumber(uFields, "coins", 0);
  const isChargebackRisk = getFieldBool(uFields, "chargebackRisk");
  const isChargebackHold = getFieldBool(uFields, "chargebackHold");
  const chargebackCount = getFieldNumber(uFields, "chargebackCount", 0);
  const chargebackCoins = getFieldNumber(uFields, "chargebackCoins", 0);
  const lastChargebackSource = getFieldString(uFields, "lastChargebackSource", "");
  const heldCoins = Math.max(0, getFieldNumber(uFields, "heldCoins", 0));
  const isLinkedCbRisk = getFieldBool(uFields, "linkedChargebackRisk") || heldCoins > 0;
  const linkedCbFromName = getFieldString(uFields, "lastLinkedChargebackFromName", "");

  if (currentCoins < 0) {
    return {
      status: 403,
      body: {
        success: false,
        chargebackBlocked: true,
        error: "⚠️ Your account has a negative balance due to a chargeback. Cashout is disabled until the balance is settled."
      }
    };
  }
  if (isChargebackHold || (cfg.autoHoldChargeback && isChargebackRisk)) {
    return {
      status: 403,
      body: {
        success: false,
        chargebackBlocked: true,
        error: "⚠️ Your cashout is temporarily on hold due to a chargeback/reversal security review. Please contact support."
      }
    };
  }
  const availableWithdrawCoins = Math.max(0, currentCoins - heldCoins);
  if (heldCoins > 0 && coinsToWithdraw > availableWithdrawCoins) {
    const heldTk = (heldCoins / 10000).toFixed(2).replace(/\.00$/, "");
    const availTk = (availableWithdrawCoins / 10000).toFixed(2).replace(/\.00$/, "");
    return {
      status: 400,
      body: {
        success: false,
        error: `⚠️ ${heldCoins.toLocaleString()} Coins are temporarily on hold for P2P chargeback review. You can withdraw up to ${availableWithdrawCoins.toLocaleString()} Coins.`
      }
    };
  }
  if (currentCoins < coinsToWithdraw) {
    return {
      status: 400,
      body: {
        success: false,
        error: `Insufficient balance! You currently have ${currentCoins.toLocaleString()} Coins.`
      }
    };
  }

  const takaAmount = Number((coinsToWithdraw / 10000).toFixed(2));
  const usdAmount = Number((coinsToWithdraw / coinsPerUsd).toFixed(2));
  let feeAmount = 0;
  let netUsdAmount = usdAmount;
  let netTakaAmount = takaAmount;

  if (isCrypto) {
    feeAmount = network === "Polygon"
      ? cfg.polygonFeeUsd
      : (network === "BEP20" ? cfg.bep20FeeUsd : cfg.binancePayFeeUsd);
    feeAmount = Number(feeAmount.toFixed(2));
    netUsdAmount = Number((usdAmount - feeAmount).toFixed(2));
    if (netUsdAmount <= 0) {
      return { status: 400, body: { success: false, error: `Withdrawal amount must be greater than the network fee ($${feeAmount.toFixed(2)}).` } };
    }
  } else {
    feeAmount = Number(((takaAmount * cfg.bkashFeePercent) / 100).toFixed(2));
    netTakaAmount = Number((takaAmount - feeAmount).toFixed(2));
    if (netTakaAmount <= 0) {
      return { status: 400, body: { success: false, error: `Withdrawal amount must be greater than the transaction fee.` } };
    }
  }

  const holderName = String(body.holderName || getFieldString(uFields, "walletHolderName", "") || getFieldString(uFields, "name", "User")).trim();
  const userEmail = getFieldString(uFields, "email", "");
  const deviceId = getFieldString(uFields, "deviceId", "") || String(body.deviceId || "").trim();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const wDocId = `wd_${uid.slice(0, 8)}_${now}_${Math.floor(100 + Math.random() * 900)}`;

  // Step 2 Fraud Intelligence: Check VPN, Duplicate bKash/Nagad Number, and Duplicate Device across other accounts
  const [ipRep, phoneMatches, deviceMatches] = await Promise.all([
    checkIpReputation(clientIp),
    queryFirestoreEq(adminToken, "withdrawals", "phone", phone, 10).catch(() => []),
    deviceId ? queryFirestoreEq(adminToken, "users", "deviceId", deviceId, 10).catch(() => []) : Promise.resolve([])
  ]);

  const otherPhoneUsers = Array.from(new Set(
    phoneMatches.map(d => getFieldString(d.fields, "userId", "")).filter(id => id && id !== uid)
  ));
  const otherDeviceUsers = deviceMatches.map(d => d.id).filter(id => id && id !== uid);

  const fraudFlags = [];
  const fraudReasons = [];
  if (otherPhoneUsers.length > 0) {
    fraudFlags.push(isCrypto ? "DUPLICATE_WALLET" : "DUPLICATE_PHONE");
    fraudReasons.push(`একই ${method} ${isCrypto ? "ওয়ালেট অ্যাড্রেস" : "নম্বর"} আগে আরও ${otherPhoneUsers.length}টি ভিন্ন অ্যাকাউন্টে ব্যবহৃত হয়েছে`);
  }
  if (otherDeviceUsers.length > 0) {
    fraudFlags.push("DUPLICATE_DEVICE");
    fraudReasons.push(`একই ডিভাইসে আরও ${otherDeviceUsers.length}টি অ্যাকাউন্ট পাওয়া গেছে`);
  }
  if (ipRep.isVpn) {
    fraudFlags.push("VPN_DETECTED");
    fraudReasons.push(`VPN/Proxy IP (${clientIp}) থেকে উইথড্রল রিকোয়েস্ট পাঠানো হয়েছে`);
  }
  if (isChargebackRisk || chargebackCount > 0) {
    fraudFlags.push("CHARGEBACK_RISK");
    const cbTaka = (chargebackCoins / 10000).toFixed(2);
    const cbSrc = lastChargebackSource ? ` (${lastChargebackSource})` : "";
    fraudReasons.push(`⚠️ চার্জব্যাক রিস্ক: ${Math.max(1, chargebackCount)}টি রিভার্সাল / ৳${cbTaka}${cbSrc}`);
  }
  if (isLinkedCbRisk && heldCoins > 0) {
    fraudFlags.push("LINKED_CB_HOLD");
    const heldTk = (heldCoins / 10000).toFixed(2);
    fraudReasons.push(`🔒 P2P লিংকড চার্জব্যাক হোল্ড: ৳${heldTk}${linkedCbFromName ? " (" + linkedCbFromName + " থেকে)" : ""}`);
  }

  const fraudRisk = (otherPhoneUsers.length > 0 || isChargebackRisk || chargebackCount > 0 || fraudFlags.length >= 2)
    ? "HIGH"
    : (fraudFlags.length === 1 ? "MEDIUM" : "LOW");
  const fraudSummary = fraudReasons.join(" • ");

  // Atomic commit with optimistic concurrency lock (prevents double-spend / negative balance on rapid double-clicks)
  const userPrecondition = userDoc.updateTime ? { updateTime: userDoc.updateTime } : { exists: true };
  await commitWrites(adminToken, [
    {
      transform: {
        document: docPath(`users/${uid}`),
        fieldTransforms: [
          { fieldPath: "coins", increment: { integerValue: String(-coinsToWithdraw) } }
        ]
      },
      currentDocument: userPrecondition
    },
    {
      update: {
        name: docPath(`withdrawals/${wDocId}`),
        fields: {
          userId: { stringValue: uid },
          userName: { stringValue: holderName },
          email: { stringValue: userEmail },
          method: { stringValue: method },
          network: { stringValue: network },
          currency: { stringValue: isCrypto ? method : "BDT" },
          usdRateBdt: { doubleValue: cfg.usdtBdtRate },
          usdAmount: { doubleValue: usdAmount },
          netUsdAmount: { doubleValue: netUsdAmount },
          taka: { doubleValue: takaAmount },
          netTaka: { doubleValue: netTakaAmount },
          feeAmount: { doubleValue: feeAmount },
          feeCurrency: { stringValue: isCrypto ? method : "BDT" },
          coins: { integerValue: String(coinsToWithdraw) },
          phone: { stringValue: phone },
          contactPhone: { stringValue: contactPhone },
          userIP: { stringValue: clientIp },
          deviceId: { stringValue: deviceId },
          verifiedByServer: { booleanValue: true },
          fraudRisk: { stringValue: fraudRisk },
          fraudFlags: { stringValue: fraudFlags.join(",") },
          fraudSummary: { stringValue: fraudSummary },
          vpnFlagged: { booleanValue: Boolean(ipRep.isVpn) },
          chargebackFlagged: { booleanValue: Boolean(isChargebackRisk || chargebackCount > 0) },
          status: { stringValue: "Pending" },
          createdAt: { timestampValue: nowIso }
        }
      }
    }
  ]);

  const cryptoFeeNote = feeAmount > 0 ? ` (after $${feeAmount.toFixed(2)} fee)` : "";
  const bkashFeeNote = feeAmount > 0 ? ` (after ৳${feeAmount} fee)` : "";

  return {
    status: 200,
    body: {
      success: true,
      withdrawalId: wDocId,
      taka: takaAmount,
      netTaka: netTakaAmount,
      usdAmount: usdAmount,
      netUsdAmount: netUsdAmount,
      feeAmount: feeAmount,
      usdRateBdt: cfg.usdtBdtRate,
      network: network,
      coinsDeducted: coinsToWithdraw,
      message: isCrypto
        ? `✅ Withdrawal request submitted! $${netUsdAmount.toFixed(2)} ${method}${cryptoFeeNote} (${network}) will be sent to your account (${phone.length > 16 ? phone.slice(0, 6) + "..." + phone.slice(-4) : phone}) within 24 hours.`
        : `✅ Withdrawal request submitted! ৳${netTakaAmount}${bkashFeeNote} will be sent to your ${method} account (${phone}) within 24 hours.`
    }
  };
}


// =========================================================================
// AUDIT FIXES: PIN MANAGEMENT, P2P RECEIVER LOOKUP, REFERRALS, LEADERBOARD, TASK SUBMISSION
// =========================================================================
function getBdWeekKeyServer(tsMs) {
  const bd = new Date(tsMs + 6 * 60 * 60 * 1000);
  const day = bd.getUTCDay(); // 0=Sun, 1=Mon
  const diffToMon = (day === 0 ? -6 : 1 - day);
  const mon = new Date(bd.getTime() + diffToMon * 86400000);
  return mon.toISOString().slice(0, 10);
}

function sha256Hex(str) {
  return crypto.createHash("sha256").update(String(str)).digest("hex");
}

// 1. Set or Change 4-digit Security PIN -> stored in server-only user_secrets/{uid}
async function handleSetSecurityPin(uid, body, adminToken) {
  const pin = String(body.pin || "").trim();
  const currentPin = String(body.currentPin || "").trim();
  if (!/^\d{4}$/.test(pin)) {
    return { status: 400, body: { success: false, error: "Please enter a valid 4-digit security PIN (e.g., 1234)." } };
  }

  const [secretDoc, userDoc] = await Promise.all([
    getFirestoreDoc(adminToken, `user_secrets/${uid}`),
    getFirestoreDoc(adminToken, `users/${uid}`)
  ]);
  if (!userDoc) {
    return { status: 404, body: { success: false, error: "User account not found." } };
  }

  const sFields = (secretDoc && secretDoc.fields) || {};
  const uFields = userDoc.fields || {};
  const existingHash = getFieldString(sFields, "securityPinHash", "") || getFieldString(uFields, "securityPinHash", "");

  if (existingHash) {
    if (!/^\d{4}$/.test(currentPin)) {
      return { status: 400, body: { success: false, error: "Please enter your current 4-digit PIN to change it." } };
    }
    if (sha256Hex(currentPin) !== existingHash) {
      return { status: 401, body: { success: false, error: "Current PIN is incorrect. Please try again." } };
    }
  }

  const newPinHash = sha256Hex(pin);
  const nowIso = new Date().toISOString();

  await commitWrites(adminToken, [
    {
      update: {
        name: docPath(`user_secrets/${uid}`),
        fields: {
          securityPinHash: { stringValue: newPinHash },
          failedPinAttempts: { integerValue: "0" },
          pinLockedUntil: { integerValue: "0" },
          updatedAt: { timestampValue: nowIso }
        }
      }
    },
    {
      update: {
        name: docPath(`users/${uid}`),
        fields: {
          hasSecurityPin: { booleanValue: true }
        }
      },
      updateMask: { fieldPaths: ["hasSecurityPin"] }
    }
  ]);

  return {
    status: 200,
    body: {
      success: true,
      hasSecurityPin: true,
      message: "✅ Your 4-digit security PIN has been saved successfully!"
    }
  };
}

// 2. P2P Receiver Lookup -> returns ONLY safe public fields (uid, name)
async function handleLookupP2PReceiver(uid, body, adminToken) {
  const input = String(body.query || "").trim();
  if (!input || input.length > 120) {
    return { status: 400, body: { success: false, error: "Please enter a valid User ID, referral code, or email." } };
  }

  let rUid = null;
  let rFields = null;

  // 1) Direct UID match
  if (/^[a-zA-Z0-9_-]{6,64}$/.test(input)) {
    const directDoc = await getFirestoreDoc(adminToken, `users/${input}`).catch(() => null);
    if (directDoc && directDoc.fields) {
      rUid = input;
      rFields = directDoc.fields;
    }
  }

  // 2) Invite Code match
  if (!rFields) {
    const cleanCode = input.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (cleanCode.length >= 3) {
      const codeHits = await queryFirestoreEq(adminToken, "users", "myInviteCode", cleanCode, 1);
      if (codeHits.length > 0) {
        rUid = codeHits[0].id;
        rFields = codeHits[0].fields;
      }
    }
  }

  // 3) Email match
  if (!rFields && input.includes("@")) {
    const emailHits = await queryFirestoreEq(adminToken, "users", "email", input.toLowerCase(), 1);
    if (emailHits.length > 0) {
      rUid = emailHits[0].id;
      rFields = emailHits[0].fields;
    }
  }

  if (!rFields || !rUid) {
    return { status: 404, body: { success: false, error: "⚠️ No user found! Please check the User ID or referral code." } };
  }

  if (rUid === uid) {
    return { status: 400, body: { success: false, error: "⚠️ You cannot transfer balance to your own account." } };
  }

  if (getFieldBool(rFields, "isBlocked", false) || getFieldBool(rFields, "isSuspended", false)) {
    return { status: 403, body: { success: false, error: "⚠️ This user account is currently suspended." } };
  }

  return {
    status: 200,
    body: {
      success: true,
      receiver: {
        uid: rUid,
        name: getFieldString(rFields, "name", "User"),
        photoURL: getFieldString(rFields, "photoURL", "")
      }
    }
  };
}

// 3. My Referrals List -> returns ONLY safe public referral fields
async function handleGetMyReferrals(uid, adminToken) {
  const userDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User not found" } };
  }
  const myInviteCode = getFieldString(userDoc.fields, "myInviteCode", "").trim();
  if (!myInviteCode) {
    return { status: 200, body: { success: true, referrals: [] } };
  }

  const [hits, notifHits] = await Promise.all([
    queryFirestoreEq(adminToken, "users", "referredBy", myInviteCode, 200),
    queryFirestoreEq(adminToken, "notifications", "userId", uid, 300).catch(() => [])
  ]);

  const referrerTotalCommission = getFieldNumber(userDoc.fields, "referralCommissionEarned", 0);

  // Build Last 30-Day affiliate commission series (UTC+6 BD calendar days)
  // and aggregate per-friend commission from referral notifications
  const dayBuckets = new Map();
  const orderedDays = [];
  const nowMs = Date.now();
  const BD_OFFSET_MS = 6 * 3600 * 1000;
  for (let i = 29; i >= 0; i--) {
    const d = new Date(nowMs - i * 86400000 + BD_OFFSET_MS);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    const key = `${y}-${m}-${day}`;
    const label = `${m}/${day}`;
    dayBuckets.set(key, 0);
    orderedDays.push({ key, label });
  }

  let last30DaysTotalCoins = 0;
  const commByFromUid = new Map();
  const parsedRefNotifs = [];

  for (const n of (notifHits || [])) {
    const nf = n.fields || {};
    const nType = getFieldString(nf, "type", "").toLowerCase();
    if (nType !== "referral") continue;

    let cCoins = getFieldNumber(nf, "commissionCoins", 0);
    const msg = getFieldString(nf, "message", "");
    if (cCoins <= 0) {
      const m = msg.match(/Earned\s*\+?([\d,]+)\s*Coins/i);
      if (m) cCoins = parseInt(m[1].replace(/,/g, ""), 10) || 0;
    }

    const fromUid = getFieldString(nf, "fromUserId", "").trim();
    if (cCoins > 0) {
      if (fromUid) {
        commByFromUid.set(fromUid, (commByFromUid.get(fromUid) || 0) + cCoins);
      } else if (msg) {
        parsedRefNotifs.push({ msgLower: msg.toLowerCase(), coins: cCoins });
      }
    }

    const tsIso = (nf.createdAt && nf.createdAt.timestampValue) ? nf.createdAt.timestampValue : "";
    if (!tsIso) continue;
    const tsMs = Date.parse(tsIso);
    if (!Number.isFinite(tsMs)) continue;
    const d = new Date(tsMs + BD_OFFSET_MS);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    if (dayBuckets.has(key) && cCoins > 0) {
      dayBuckets.set(key, (dayBuckets.get(key) || 0) + cCoins);
      last30DaysTotalCoins += cCoins;
    }
  }

  const referrals = hits.map(d => {
    const f = d.fields || {};
    const createdAtTs = (f.createdAt && f.createdAt.timestampValue) ? f.createdAt.timestampValue : null;
    const name = getFieldString(f, "name", "User");
    const directGenerated = getFieldNumber(f, "referralCommissionGeneratedByMe", 0);
    let generatedCoins = directGenerated;
    if (generatedCoins <= 0) {
      const byUidVal = commByFromUid.get(d.id) || 0;
      if (byUidVal > 0) {
        generatedCoins = byUidVal;
      } else if (name && name.length >= 3) {
        const lowerName = name.toLowerCase();
        let nameSum = 0;
        for (const pn of parsedRefNotifs) {
          if (pn.msgLower.includes(lowerName)) nameSum += pn.coins;
        }
        generatedCoins = nameSum;
      }
    }
    return {
      id: d.id,
      name,
      photoURL: getFieldString(f, "photoURL", ""),
      referralActivated: getFieldBool(f, "referralActivated", false),
      referralCommissionEarned: getFieldNumber(f, "referralCommissionEarned", 0),
      commissionGeneratedCoins: generatedCoins,
      createdAtIso: createdAtTs
    };
  });

  // Historical fallback: if there is exactly 1 active referral and no per-friend counter yet,
  // attribute the referrer's total commission to that active referral so it shows accurately.
  const activeRefs = referrals.filter(r => r.referralActivated);
  if (activeRefs.length === 1 && activeRefs[0].commissionGeneratedCoins <= 0 && referrerTotalCommission > 0) {
    activeRefs[0].commissionGeneratedCoins = referrerTotalCommission;
  }

  const last30Days = orderedDays.map(d => ({
    key: d.key,
    label: d.label,
    coins: dayBuckets.get(d.key) || 0
  }));

  return {
    status: 200,
    body: {
      success: true,
      referrals,
      last30Days,
      last30DaysTotalCoins
    }
  };
}

// 4. Daily & Weekly Challenge Leaderboard -> returns ONLY safe public leaderboard fields
async function handleGetChallengeLeaderboard(body, adminToken) {
  const now = Date.now();
  const todayKey = String(body.todayKey || getBdDateKey(now)).slice(0, 10);
  const weekKey = String(body.weekKey || getBdWeekKeyServer(now)).slice(0, 10);
  const ADMIN_EMAIL = "marufbro360x@gmail.com";

  const [dailyHits, weeklyHits] = await Promise.all([
    queryFirestoreEq(adminToken, "users", "dailyEarnedDate", todayKey, 100),
    queryFirestoreEq(adminToken, "users", "weeklyChallengeKey", weekKey, 100)
  ]);

  const daily = [];
  for (const d of dailyHits) {
    const f = d.fields || {};
    if (getFieldString(f, "email", "").toLowerCase() === ADMIN_EMAIL) continue;
    const coins = getFieldNumber(f, "dailyEarnedCoins", 0);
    if (coins <= 0) continue;
    daily.push({
      uid: d.id,
      name: getFieldString(f, "name", "Player"),
      photoURL: getFieldString(f, "photoURL", ""),
      dailyEarnedCoins: coins
    });
  }

  const weekly = [];
  for (const d of weeklyHits) {
    const f = d.fields || {};
    if (getFieldString(f, "email", "").toLowerCase() === ADMIN_EMAIL) continue;
    const teamCoins = getFieldNumber(f, "weeklyTeamEarnedCoins", 0);
    const activeRefs = getFieldNumber(f, "weeklyActiveReferrals", 0);
    if (teamCoins <= 0 && activeRefs <= 0) continue;
    weekly.push({
      uid: d.id,
      name: getFieldString(f, "name", "Affiliate"),
      photoURL: getFieldString(f, "photoURL", ""),
      weeklyTeamEarnedCoins: teamCoins,
      weeklyActiveReferrals: activeRefs
    });
  }

  return {
    status: 200,
    body: {
      success: true,
      todayKey,
      weekKey,
      daily,
      weekly
    }
  };
}

// 5. Server-Verified Manual Task Submission -> reads reward from tasks/{taskId}, prevents fake reward & spam
async function handleSubmitTask(uid, body, adminToken, clientIp) {
  const taskId = String(body.taskId || "").trim();
  const proofNotes = String(body.proofNotes || "").trim();
  const proofImage = String(body.proofImage || "").trim();

  if (!taskId || taskId.length > 100) {
    return { status: 400, body: { success: false, error: "Invalid task ID." } };
  }
  if (!proofNotes || proofNotes.length > 500) {
    return { status: 400, body: { success: false, error: "Proof notes must be between 1 and 500 characters." } };
  }
  if (!proofImage || proofImage.length > 950000) {
    return { status: 400, body: { success: false, error: "Screenshot is missing or exceeds the maximum file size." } };
  }

  const [userDoc, taskDoc, existingSubs] = await Promise.all([
    getFirestoreDoc(adminToken, `users/${uid}`),
    getFirestoreDoc(adminToken, `tasks/${taskId}`),
    queryFirestoreEq(adminToken, "submissions", "taskId", taskId, 300)
  ]);

  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User account not found." } };
  }
  const uFields = userDoc.fields;
  if (getFieldBool(uFields, "isBlocked", false) || getFieldBool(uFields, "isSuspended", false)) {
    return { status: 403, body: { success: false, error: "Your account is currently suspended." } };
  }

  if (!taskDoc || !taskDoc.fields) {
    return { status: 404, body: { success: false, error: "This task is no longer active." } };
  }
  const tFields = taskDoc.fields;
  if (getFieldString(tFields, "status", "Active") === "Paused") {
    return { status: 400, body: { success: false, error: "This task is temporarily paused." } };
  }

  // Duplicate proofNotes check & per-user pending spam lock
  const normNotes = proofNotes.toLowerCase();
  let userPendingCount = 0;
  for (const s of existingSubs) {
    const sf = s.fields || {};
    if (getFieldString(sf, "proofNotes", "").trim().toLowerCase() === normNotes) {
      return {
        status: 409,
        body: { success: false, error: "⚠️ A submission with this email or number already exists for this task.\n\nDuplicate submissions are strictly prohibited." }
      };
    }
    if (getFieldString(sf, "userId", "") === uid && getFieldString(sf, "status", "") === "Pending") {
      userPendingCount++;
    }
  }
  if (userPendingCount >= 2) {
    return {
      status: 429,
      body: { success: false, error: "⚠️ You already have a pending submission for this task. Please wait for admin approval." }
    };
  }

  const rewardTaka = getFieldNumber(tFields, "taka", 0);
  const rewardCoins = Math.round(rewardTaka * 10000);
  const taskTitle = getFieldString(tFields, "title", "Task");

  const now = new Date();
  const bdNow = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  const formattedDate = bdNow.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const formattedTime = bdNow.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "UTC" });
  const fullTimestampString = `${formattedDate}, ${formattedTime}`;
  const subId = `sub_${uid.slice(0, 8)}_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;

  await commitWrites(adminToken, [
    {
      update: {
        name: docPath(`submissions/${subId}`),
        fields: {
          taskId: { stringValue: taskId },
          taskTitle: { stringValue: taskTitle },
          userId: { stringValue: uid },
          userName: { stringValue: getFieldString(uFields, "name", "User") },
          userEmail: { stringValue: getFieldString(uFields, "email", "") },
          userInviteCode: { stringValue: getFieldString(uFields, "myInviteCode", "") },
          rewardTaka: { doubleValue: rewardTaka },
          rewardCoins: { integerValue: String(rewardCoins) },
          proofNotes: { stringValue: proofNotes },
          proofImage: { stringValue: proofImage },
          submittedTime: { stringValue: fullTimestampString },
          userIP: { stringValue: clientIp || "Unknown" },
          verifiedByServer: { booleanValue: true },
          status: { stringValue: "Pending" },
          createdAt: { timestampValue: now.toISOString() }
        }
      }
    }
  ]);

  return {
    status: 200,
    body: {
      success: true,
      submissionId: subId,
      message: "Your proof has been submitted successfully! Coins will be credited once approved by admin."
    }
  };
}

// =========================================================================
// MAIN SERVERLESS HANDLER (Vercel & Netlify Compatible)
// =========================================================================
const ALLOWED_CORS_ORIGINS = new Set([
  "https://www.takarewardpro.com",
  "https://takarewardpro.com",
  "https://takareward-pro.vercel.app"
]);
function getAllowedCorsOrigin(reqObj) {
  const hdrs = (reqObj && reqObj.headers) || {};
  const origin = String(hdrs.origin || hdrs.Origin || "").trim();
  if (ALLOWED_CORS_ORIGINS.has(origin)) return origin;
  return "https://www.takarewardpro.com";
}
const universalHandler = async (req, res) => {
  if (res && typeof res.setHeader === "function") {
    res.setHeader("Access-Control-Allow-Origin", getAllowedCorsOrigin(req));
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }

  if (req.method === "OPTIONS") {
    return res.status(200).json({ ok: true });
  }
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  try {
    const authHeader = (req.headers && (req.headers.authorization || req.headers.Authorization)) || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const decoded = await verifyFirebaseIdToken(idToken);
    const uid = decoded.uid;

    const body = (req.body && typeof req.body === "object")
      ? req.body
      : (typeof req.body === "string" && req.body ? JSON.parse(req.body) : {});

    const action = String(body.action || "").trim();
    const adminToken = await getGoogleAdminToken();
    const clientIp = getClientIp(req);

    let result;
    if (action === "register_user") {
      result = await handleRegisterUser(uid, decoded.email, body, adminToken, clientIp);
    } else if (action === "security_check") {
      result = await handleSecurityCheck(uid, body, adminToken, clientIp);
    } else if (action === "daily_claim") {
      result = await handleDailyClaim(uid, adminToken, clientIp);
    } else if (action === "browsing_claim") {
      result = await handleBrowsingClaim(uid, body, adminToken, clientIp);
    } else if (action === "apply_referral") {
      result = await handleApplyReferral(uid, body, adminToken, clientIp);
    } else if (action === "request_withdraw") {
      result = await handleRequestWithdraw(uid, body, adminToken, clientIp);
    } else if (action === "set_security_pin") {
      result = await handleSetSecurityPin(uid, body, adminToken);
    } else if (action === "lookup_p2p_receiver") {
      result = await handleLookupP2PReceiver(uid, body, adminToken);
    } else if (action === "get_my_referrals") {
      result = await handleGetMyReferrals(uid, adminToken);
    } else if (action === "get_challenge_leaderboard") {
      result = await handleGetChallengeLeaderboard(body, adminToken);
    } else if (action === "submit_task") {
      result = await handleSubmitTask(uid, body, adminToken, clientIp);
    } else {
      return res.status(400).json({ success: false, error: "Unknown wallet action" });
    }

    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error("[Wallet Action Error]", err);
    const msg = err && err.message ? err.message : "Internal server error";
    const status = (err && err.statusCode)
      ? err.statusCode
      : (/token|auth|expired|signature|audience|issuer/i.test(msg) ? 401 : 500);
    return res.status(status).json({ success: false, error: msg });
  }
};

module.exports = universalHandler;
module.exports.handler = universalHandler;
