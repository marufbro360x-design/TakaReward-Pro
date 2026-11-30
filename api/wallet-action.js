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
      const conflictErr = new Error("আরেকটি রিকোয়েস্ট প্রসেস হচ্ছে, ১ সেকেন্ড পর আবার চেষ্টা করুন।");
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
      return { status: 403, body: { success: false, blocked: true, error: "🚫 আপনার অ্যাকাউন্টটি ব্যান/স্থগিত করা হয়েছে। সাপোর্টে যোগাযোগ করুন।" } };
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
          error: "🛡️ VPN বা Proxy চালু রেখে নতুন অ্যাকাউন্ট খোলা যাবে না! অনুগ্রহ করে VPN বন্ধ করে আসল ইন্টারনেট দিয়ে চেষ্টা করুন।"
        }
      };
    }

    // Layer 2, 3 & 4: Parallel Device Lock, Cross-Browser Fingerprint+Subnet Lock, and IP Lock
    const [sameDeviceDocs, sameCrossDocs, sameIpDocs] = await Promise.all([
      deviceId ? queryFirestoreEq(adminToken, "users", "deviceId", deviceId, 3).catch(() => []) : Promise.resolve([]),
      crossBrowserKey ? queryFirestoreEq(adminToken, "users", "crossBrowserKey", crossBrowserKey, 3).catch(() => []) : Promise.resolve([]),
      (!isPrivateOrLocalIp(clientIp)) ? queryFirestoreEq(adminToken, "users", "registerIP", clientIp, 3).catch(() => []) : Promise.resolve([])
    ]);

    if (sameDeviceDocs.some(d => d.id !== uid)) {
      return {
        status: 403,
        body: {
          success: false,
          blocked: true,
          reason: "DUPLICATE_DEVICE",
          error: "🚫 এই ডিভাইসে ইতিমধ্যে একটি অ্যাকাউন্ট খোলা আছে! ১টি ফোনে ১টির বেশি অ্যাকাউন্ট খোলা নিষিদ্ধ — অনুগ্রহ করে আপনার আগের ইমেইল দিয়ে লগইন করুন।"
        }
      };
    }

    if (sameCrossDocs.some(d => d.id !== uid)) {
      return {
        status: 403,
        body: {
          success: false,
          blocked: true,
          reason: "CROSS_BROWSER_DEVICE",
          error: "🚫 অন্য ব্রাউজার বা ইনকগনিটো ব্যবহার করেও এই ডিভাইসে নতুন অ্যাকাউন্ট খোলা যাবে না! অনুগ্রহ করে আপনার আগের অ্যাকাউন্টে লগইন করুন।"
        }
      };
    }

    if (sameIpDocs.filter(d => d.id !== uid).length >= 2) {
      return {
        status: 403,
        body: {
          success: false,
          blocked: true,
          reason: "IP_LIMIT",
          error: "🚫 এই ইন্টারনেট/IP থেকে সর্বোচ্চ অ্যাকাউন্ট লিমিট পূর্ণ হয়ে গেছে! নতুন অ্যাকাউন্ট খোলা সম্ভব নয়।"
        }
      };
    }
  }

  // Create new user document safely on server (always starts with coins: 0)
  const myCode = "TR" + Math.floor(10000 + Math.random() * 90000);
  const name = String(body.name || "User").trim().slice(0, 80);
  const photoURL = String(body.photoURL || "").trim().slice(0, 500);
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
    return { status: 403, body: { success: false, error: "🛡️ VPN বা Proxy চালু আছে! অনুগ্রহ করে VPN বন্ধ করে ডেইলি বোনাস ক্লেইম করুন।" } };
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
        error: `আপনি ইতিমধ্যে আজকের বোনাস নিয়েছেন! ${remHours} ঘণ্টা পর আবার ক্লেইম করতে পারবেন।`,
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
      message: "🎉 অভিনন্দন! ১.০০ টাকা (১০,০০০ কয়েন) ডেইলি বোনাস আপনার একাউন্টে যোগ হয়েছে!"
    }
  };
}

// =========================================================================
// ACTION 2: BROWSING / SURF AD CLAIM (server-verified reward + 24h per-task cooldown)
// =========================================================================
async function handleBrowsingClaim(uid, body, adminToken, clientIp) {
  const ipRep = await checkIpReputation(clientIp);
  if (ipRep.isVpn) {
    return { status: 403, body: { success: false, error: "🛡️ VPN বা Proxy ব্যবহার করে ব্রাউজিং টাস্ক ক্লেইম করা যাবে না!" } };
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
    return { status: 429, body: { success: false, error: "অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।" } };
  }

  const todayKey = getBdDateKey(now);
  const storedDateKey = getFieldString(uFields, "browsingClaimDate", "");
  const countToday = storedDateKey === todayKey ? getFieldNumber(uFields, "browsingClaimCountToday", 0) : 0;
  if (countToday >= MAX_DAILY_BROWSING_CLAIMS) {
    return {
      status: 429,
      body: { success: false, error: `আপনি আজকের সর্বোচ্চ ${MAX_DAILY_BROWSING_CLAIMS}টি ব্রাউজিং টাস্ক সম্পন্ন করেছেন! আগামীকাল আবার চেষ্টা করুন।` }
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
        body: { success: false, error: "আপনি আজ ইতিমধ্যে এই ব্রাউজিং টাস্কটি সম্পন্ন করেছেন! ২৪ ঘণ্টা পর আবার চেষ্টা করুন।" }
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
        return { status: 400, body: { success: false, error: "এই ব্রাউজিং টাস্কটি বর্তমানে বন্ধ আছে।" } };
      }
      rewardCoins = Math.min(5000, Math.max(100, getFieldNumber(taskDoc.fields, "rewardCoins", 500)));
      taskTitle = getFieldString(taskDoc.fields, "title", taskTitle);
    } else if (/^(ow_|trf_|traffic_|offerwall_|\d{3,12}$)/i.test(rawTaskId)) {
      // Allow valid live Offerwall.GG traffic IDs with strict 500 coin cap (protected by daily cap)
      rewardCoins = 500;
    } else {
      return { status: 400, body: { success: false, error: "অবৈধ ব্রাউজিং টাস্ক আইডি!" } };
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
// ACTION 3: APPLY REFERRAL CODE (+30,000 to user, +10,000 to referrer, once ever)
// =========================================================================
async function handleApplyReferral(uid, body, adminToken, clientIp) {
  const ipRep = await checkIpReputation(clientIp);
  if (ipRep.isVpn) {
    return { status: 403, body: { success: false, error: "🛡️ VPN বা Proxy বন্ধ করে আসল ইন্টারনেট দিয়ে রেফারেল কোড ব্যবহার করুন।" } };
  }
  let code = String(body.inviteCode || "").trim().replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (/^\d{5}$/.test(code)) code = "TR" + code;
  if (!code || code.length < 4 || code.length > 20) {
    return { status: 400, body: { success: false, error: "অনুগ্রহ করে একটি সঠিক রেফারেল কোড দিন!" } };
  }

  const userDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User profile not found" } };
  }
  const uFields = userDoc.fields;
  if (getFieldString(uFields, "referredBy", "")) {
    return { status: 400, body: { success: false, error: "আপনি ইতিমধ্যে একটি রেফারেল কোড ব্যবহার করেছেন!" } };
  }
  if (getFieldString(uFields, "myInviteCode", "").toUpperCase() === code) {
    return { status: 400, body: { success: false, error: "আপনি নিজের রেফারেল কোড নিজে ব্যবহার করতে পারবেন না!" } };
  }

  const matches = await queryFirestoreEq(adminToken, "users", "myInviteCode", code, 1);
  if (!matches.length) {
    return { status: 404, body: { success: false, error: "এই রেফারেল কোডটি পাওয়া যায়নি! সঠিক কোড দিন।" } };
  }
  const referrer = matches[0];
  if (referrer.id === uid) {
    return { status: 400, body: { success: false, error: "আপনি নিজের রেফারেল কোড নিজে ব্যবহার করতে পারবেন না!" } };
  }

  // Anti-self-referral device check: block if same deviceId already claimed a referral bonus
  const userDeviceId = getFieldString(uFields, "deviceId", "") || String(body.deviceId || "").trim();
  const refDeviceId = getFieldString(referrer.fields, "deviceId", "");
  if (userDeviceId && refDeviceId && userDeviceId === refDeviceId) {
    return { status: 403, body: { success: false, error: "একই ডিভাইস থেকে নিজের রেফারেল কোড ব্যবহার করা যাবে না!" } };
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
    {
      transform: {
        document: docPath(`users/${referrer.id}`),
        fieldTransforms: [
          { fieldPath: "coins", increment: { integerValue: "10000" } },
          { fieldPath: "referralCount", increment: { integerValue: "1" } }
        ]
      }
    }
  ]);

  return {
    status: 200,
    body: {
      success: true,
      coinsAdded: 30000,
      referredBy: code,
      message: "🎉 অভিনন্দন! আপনার একাউন্টে ৩০,০০০ কয়েন যুক্ত হয়েছে এবং আপনার রেফারার ১০,০০০ কয়েন পেয়েছেন!"
    }
  };
}

// =========================================================================
// ACTION 4: SECURE WITHDRAWAL REQUEST (atomic server coin deduction + withdrawal record)
// =========================================================================
async function handleRequestWithdraw(uid, body, adminToken, clientIp) {
  const method = String(body.method || "bKash").trim();
  const phone = String(body.phone || "").trim();
  const contactPhone = String(body.contactPhone || phone).trim();
  const coinsToWithdraw = parseInt(body.coins, 10) || 0;
  const source = String(body.source || "web").trim();

  if (!["bKash", "Nagad"].includes(method)) {
    return { status: 400, body: { success: false, error: "এটি এখন বন্ধ আছে, অনুগ্রহ করে বিকাশ (bKash) ব্যবহার করুন।" } };
  }
  if (!/^01[3-9]\d{8}$/.test(phone)) {
    return { status: 400, body: { success: false, error: "সঠিক ১১ ডিজিটের পার্সোনাল মোবাইল নম্বর দিন (013-019 দিয়ে শুরু)।" } };
  }

  const minCoins = source === "mobile" ? 1050000 : 2000000;
  const minTaka = source === "mobile" ? 105 : 200;
  if (coinsToWithdraw < minCoins || coinsToWithdraw > 500000000) {
    return { status: 400, body: { success: false, error: `সর্বনিম্ন উইথড্র ${minTaka} টাকা (${minCoins.toLocaleString()} coins)!` } };
  }

  const userDoc = await getFirestoreDoc(adminToken, `users/${uid}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "User profile not found" } };
  }
  const uFields = userDoc.fields;
  if (getFieldBool(uFields, "isBlocked") || getFieldBool(uFields, "isSuspended")) {
    return { status: 403, body: { success: false, error: "আপনার অ্যাকাউন্টটি সাময়িকভাবে স্থগিত রয়েছে। সাপোর্টে যোগাযোগ করুন।" } };
  }

  const currentCoins = getFieldNumber(uFields, "coins", 0);
  if (currentCoins < coinsToWithdraw) {
    return {
      status: 400,
      body: {
        success: false,
        error: `পর্যাপ্ত কয়েন নেই! আপনার কাছে ${currentCoins.toLocaleString()} কয়েন আছে।`
      }
    };
  }

  const takaAmount = Number((coinsToWithdraw / 10000).toFixed(2));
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
    fraudFlags.push("DUPLICATE_PHONE");
    fraudReasons.push(`একই ${method} নম্বর আগে আরও ${otherPhoneUsers.length}টি ভিন্ন অ্যাকাউন্টে ব্যবহৃত হয়েছে`);
  }
  if (otherDeviceUsers.length > 0) {
    fraudFlags.push("DUPLICATE_DEVICE");
    fraudReasons.push(`একই ডিভাইসে আরও ${otherDeviceUsers.length}টি অ্যাকাউন্ট পাওয়া গেছে`);
  }
  if (ipRep.isVpn) {
    fraudFlags.push("VPN_DETECTED");
    fraudReasons.push(`VPN/Proxy IP (${clientIp}) থেকে উইথড্রল রিকোয়েস্ট পাঠানো হয়েছে`);
  }

  const fraudRisk = (otherPhoneUsers.length > 0 || fraudFlags.length >= 2)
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
          taka: { doubleValue: takaAmount },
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
          status: { stringValue: "Pending" },
          createdAt: { timestampValue: nowIso }
        }
      }
    }
  ]);

  return {
    status: 200,
    body: {
      success: true,
      withdrawalId: wDocId,
      taka: takaAmount,
      coinsDeducted: coinsToWithdraw,
      message: `✅ উইথড্রল রিকোয়েস্ট সফল হয়েছে! সর্বোচ্চ ২৪ ঘণ্টার মধ্যে ৳${takaAmount} আপনার ${method} একাউন্টে (${phone}) পাঠানো হবে।`
    }
  };
}

// =========================================================================
// MAIN SERVERLESS HANDLER (Vercel & Netlify Compatible)
// =========================================================================

// =========================================================================
// SECURITY V3 ACTIONS: PIN SECRETS, P2P LOOKUP, REFERRALS, LEADERBOARDS, PROOF SUBMIT
// =========================================================================
const MASTER_ADMIN_EMAIL_WA = "marufbro360x@gmail.com";

function hashPinLegacyWa(pin) {
  return crypto.createHash("sha256").update(String(pin).trim()).digest("hex");
}

function hashPinSaltedWa(uid, pin) {
  return crypto.createHash("sha256").update(`${String(uid)}:${String(pin).trim()}`).digest("hex");
}

function getBdDateKeyWa(ms = Date.now()) {
  const bd = new Date(ms + 6 * 3600 * 1000);
  return bd.toISOString().slice(0, 10);
}

function getBdWeekKeyWa(ms = Date.now()) {
  const bd = new Date(ms + 6 * 3600 * 1000);
  const d = new Date(Date.UTC(bd.getUTCFullYear(), bd.getUTCMonth(), bd.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function fsTimestampMs(field) {
  if (!field) return 0;
  if (field.timestampValue) {
    const t = Date.parse(field.timestampValue);
    return Number.isFinite(t) ? t : 0;
  }
  if (field.integerValue !== undefined) return Number(field.integerValue) || 0;
  return 0;
}

// 1. Set / Change 4-Digit Security PIN (Stored in Server-Only user_secrets/{uid})
async function handleSetSecurityPin(uid, body, adminToken) {
  const newPin = String(body.newPin || "").trim();
  const currentPin = String(body.currentPin || "").trim();

  if (!/^\d{4}$/.test(newPin)) {
    return { status: 400, body: { success: false, error: "দয়া করে ঠিক ৪ সংখ্যার নতুন সিকিউরিটি পিন দিন (যেমন: 1234)।" } };
  }

  const userDoc = await getFirestoreDoc(adminToken, `users/${encodeURIComponent(uid)}`);
  if (!userDoc) {
    return { status: 404, body: { success: false, error: "ইউজার অ্যাকাউন্ট পাওয়া যায়নি।" } };
  }
  const uFields = userDoc.fields || {};
  if (fsVal(uFields.isBlocked, false) || fsVal(uFields.isSuspended, false)) {
    return { status: 403, body: { success: false, error: "আপনার অ্যাকাউন্টটি সাসপেন্ড করা হয়েছে।" } };
  }

  const secretDoc = await getFirestoreDoc(adminToken, `user_secrets/${encodeURIComponent(uid)}`);
  const sFields = secretDoc ? (secretDoc.fields || {}) : {};
  const existingSecretHash = String(fsVal(sFields.pinHash, "") || "").trim();
  const existingPinVersion = Number(fsVal(sFields.pinVersion, 1)) || 1;
  const legacyHash = String(fsVal(uFields.securityPinHash, "") || "").trim();
  const hasExistingPin = Boolean(existingSecretHash || legacyHash);

  const nowMs = Date.now();
  const lockedUntil = Number(fsVal(sFields.pinLockedUntil, 0)) || 0;
  if (lockedUntil > nowMs) {
    const minsLeft = Math.ceil((lockedUntil - nowMs) / 60000);
    return { status: 429, body: { success: false, error: `বারবার ভুল পিন দেওয়ায় ${minsLeft} মিনিটের জন্য পিন পরিবর্তন লক আছে।` } };
  }

  if (hasExistingPin) {
    if (!/^\d{4}$/.test(currentPin)) {
      return { status: 400, body: { success: false, error: "পিন পরিবর্তন করতে আপনার বর্তমান ৪ সংখ্যার পিন (Current PIN) দিন।" } };
    }
    const providedSalted = hashPinSaltedWa(uid, currentPin);
    const providedLegacy = hashPinLegacyWa(currentPin);
    const isMatch = existingSecretHash
      ? (existingPinVersion >= 2 ? existingSecretHash === providedSalted : (existingSecretHash === providedSalted || existingSecretHash === providedLegacy))
      : (legacyHash === providedLegacy);

    if (!isMatch) {
      const nextFails = (Number(fsVal(sFields.failedPinAttempts, 0)) || 0) + 1;
      const nextLockUntil = nextFails >= 5 ? (nowMs + 15 * 60 * 1000) : 0;
      const secretPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/user_secrets/${uid}`;
      await commitWrites(adminToken, [{
        update: {
          name: secretPath,
          fields: {
            failedPinAttempts: { integerValue: String(nextFails) },
            pinLockedUntil: { integerValue: String(nextLockUntil) },
            updatedAt: { timestampValue: new Date(nowMs).toISOString() }
          }
        },
        updateMask: { fieldPaths: ["failedPinAttempts", "pinLockedUntil", "updatedAt"] }
      }]);
      const remTries = Math.max(0, 5 - nextFails);
      return {
        status: 401,
        body: {
          success: false,
          error: nextLockUntil > 0
            ? "৫ বার ভুল পিন দেওয়ায় ১৫ মিনিটের জন্য লক করা হয়েছে।"
            : `বর্তমান পিনটি সঠিক নয়! আর ${remTries} বার চেষ্টা করতে পারবেন।`
        }
      };
    }
  }

  const newSaltedHash = hashPinSaltedWa(uid, newPin);
  const nowIso = new Date(nowMs).toISOString();
  const secretPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/user_secrets/${uid}`;
  const userPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${uid}`;

  const writes = [{
    update: {
      name: secretPath,
      fields: {
        userId: { stringValue: uid },
        pinHash: { stringValue: newSaltedHash },
        pinVersion: { integerValue: "2" },
        failedPinAttempts: { integerValue: "0" },
        pinLockedUntil: { integerValue: "0" },
        updatedAt: { timestampValue: nowIso }
      }
    }
  }];

  // Clear legacy securityPinHash from users doc if present so no hash ever remains on users/{uid}
  if (legacyHash) {
    writes.push({
      update: {
        name: userPath,
        fields: {
          securityPinHash: { stringValue: "" },
          hasSecurityPin: { booleanValue: true }
        }
      },
      updateMask: { fieldPaths: ["securityPinHash", "hasSecurityPin"] }
    });
  } else {
    writes.push({
      update: {
        name: userPath,
        fields: {
          hasSecurityPin: { booleanValue: true }
        }
      },
      updateMask: { fieldPaths: ["hasSecurityPin"] }
    });
  }

  await commitWrites(adminToken, writes);
  return {
    status: 200,
    body: {
      success: true,
      hasSecurityPin: true,
      message: hasExistingPin ? "✅ আপনার সিকিউরিটি পিন সফলভাবে পরিবর্তন করা হয়েছে!" : "✅ আপনার ৪ সংখ্যার সিকিউরিটি পিন সফলভাবে সেট করা হয়েছে!"
    }
  };
}

// 2. P2P Receiver Lookup (Returns ONLY public name, uid, photoURL & inviteCode)
async function handleLookupP2PReceiver(uid, body, adminToken) {
  const input = String(body.receiverInput || "").trim();
  if (!input || input.length > 120) {
    return { status: 400, body: { success: false, error: "সঠিক User ID, রেফারেল কোড বা ইমেইল দিন।" } };
  }

  let receiverFields = null;
  let rUid = null;

  const directDoc = await getFirestoreDoc(adminToken, `users/${encodeURIComponent(input)}`);
  if (directDoc && directDoc.fields) {
    receiverFields = directDoc.fields;
    rUid = input;
  }

  if (!receiverFields) {
    const cleanCode = input.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (cleanCode.length >= 4) {
      const codeRows = await queryFirestoreEq(adminToken, "users", "myInviteCode", cleanCode, 1);
      if (codeRows.length > 0) {
        receiverFields = codeRows[0].fields;
        rUid = codeRows[0].id;
      }
    }
  }

  if (!receiverFields && input.includes("@")) {
    const emailRows = await queryFirestoreEq(adminToken, "users", "email", input.toLowerCase(), 1);
    if (emailRows.length > 0) {
      receiverFields = emailRows[0].fields;
      rUid = emailRows[0].id;
    }
  }

  if (!receiverFields || !rUid) {
    return { status: 404, body: { success: false, error: "⚠️ কোনো ইউজার পাওয়া যায়নি! সঠিক User ID, রেফারেল কোড বা ইমেইল দিন।" } };
  }
  if (rUid === uid) {
    return { status: 400, body: { success: false, error: "⚠️ আপনি নিজের অ্যাকাউন্টে নিজে ব্যালেন্স ট্রান্সফার করতে পারবেন না!" } };
  }
  if (fsVal(receiverFields.isBlocked, false) || fsVal(receiverFields.isSuspended, false)) {
    return { status: 403, body: { success: false, error: "⚠️ এই ইউজারের অ্যাকাউন্টটি বর্তমানে সাসপেন্ডেড, ট্রান্সফার গ্রহণ সম্ভব নয়।" } };
  }

  return {
    status: 200,
    body: {
      success: true,
      receiver: {
        uid: rUid,
        name: String(fsVal(receiverFields.name, "User")),
        photoURL: String(fsVal(receiverFields.photoURL, "") || `https://api.dicebear.com/7.x/avataaars/svg?seed=${rUid}`),
        myInviteCode: String(fsVal(receiverFields.myInviteCode, ""))
      }
    }
  };
}

// 3. Get Current User's Referrals (Returns ONLY public safe fields)
async function handleGetMyReferrals(uid, adminToken) {
  const userDoc = await getFirestoreDoc(adminToken, `users/${encodeURIComponent(uid)}`);
  if (!userDoc || !userDoc.fields) {
    return { status: 200, body: { success: true, referrals: [], activeCount: 0, pendingCount: 0 } };
  }
  const myInviteCode = String(fsVal(userDoc.fields.myInviteCode, "") || "").trim();
  if (!myInviteCode) {
    return { status: 200, body: { success: true, referrals: [], activeCount: 0, pendingCount: 0 } };
  }

  const rows = await queryFirestoreEq(adminToken, "users", "referredBy", myInviteCode, 200);
  const referrals = rows
    .filter(r => r.id !== uid)
    .map(r => {
      const f = r.fields || {};
      return {
        id: r.id,
        name: String(fsVal(f.name, "ইউজার")),
        photoURL: String(fsVal(f.photoURL, "") || `https://api.dicebear.com/7.x/avataaars/svg?seed=${r.id}`),
        referralActivated: Boolean(fsVal(f.referralActivated, false)),
        createdAtMs: fsTimestampMs(f.createdAt)
      };
    });

  referrals.sort((a, b) => {
    if (a.referralActivated !== b.referralActivated) return a.referralActivated ? -1 : 1;
    return (b.createdAtMs || 0) - (a.createdAtMs || 0);
  });

  const activeCount = referrals.filter(r => r.referralActivated).length;
  const pendingCount = referrals.length - activeCount;

  return {
    status: 200,
    body: {
      success: true,
      referrals,
      activeCount,
      pendingCount
    }
  };
}

// 4. Get Real-Time Challenge Leaderboards (Returns ONLY public name, avatar & scores)
async function handleGetChallengeLeaderboards(adminToken) {
  const todayKey = getBdDateKeyWa();
  const weekKey = getBdWeekKeyWa();

  const [dailyRows, weeklyRows] = await Promise.all([
    queryFirestoreEq(adminToken, "users", "dailyEarnedDate", todayKey, 100),
    queryFirestoreEq(adminToken, "users", "weeklyChallengeKey", weekKey, 100)
  ]);

  const daily = [];
  for (const r of dailyRows) {
    const f = r.fields || {};
    const email = String(fsVal(f.email, "")).toLowerCase();
    if (email === MASTER_ADMIN_EMAIL_WA) continue;
    const coins = Number(fsVal(f.dailyEarnedCoins, 0)) || 0;
    if (coins <= 0) continue;
    daily.push({
      uid: r.id,
      name: String(fsVal(f.name, "Player")),
      photoURL: String(fsVal(f.photoURL, "")),
      earnedCoins: coins
    });
  }
  daily.sort((a, b) => b.earnedCoins - a.earnedCoins);

  const weekly = [];
  for (const r of weeklyRows) {
    const f = r.fields || {};
    const email = String(fsVal(f.email, "")).toLowerCase();
    if (email === MASTER_ADMIN_EMAIL_WA) continue;
    const teamCoins = Number(fsVal(f.weeklyTeamEarnedCoins, 0)) || 0;
    const activeRefs = Number(fsVal(f.weeklyActiveReferrals, 0)) || 0;
    if (teamCoins <= 0 && activeRefs <= 0) continue;
    weekly.push({
      uid: r.id,
      name: String(fsVal(f.name, "Affiliate")),
      photoURL: String(fsVal(f.photoURL, "")),
      teamCoins,
      activeRefs
    });
  }

  return {
    status: 200,
    body: {
      success: true,
      todayKey,
      weekKey,
      daily: daily.slice(0, 50),
      weekly: weekly.slice(0, 50)
    }
  };
}

// 5. Server-Verified Manual Task Proof Submission (Authoritative reward from tasks/{taskId}, anti-spam & duplicate lock)
async function handleSubmitTaskProof(uid, decodedEmail, body, adminToken, clientIp) {
  const taskId = String(body.taskId || "").trim();
  const proofNotes = String(body.proofNotes || "").trim();
  const proofImage = String(body.proofImage || "").trim();

  if (!taskId || taskId.length > 100) {
    return { status: 400, body: { success: false, error: "সঠিক টাস্ক আইডি পাওয়া যায়নি।" } };
  }
  if (!proofNotes || proofNotes.length > 300) {
    return { status: 400, body: { success: false, error: "প্রুফ নোট ১ থেকে ৩০০ অক্ষরের মধ্যে হতে হবে।" } };
  }
  if (!proofImage || !proofImage.startsWith("data:image/") || proofImage.length > 1500000) {
    return { status: 400, body: { success: false, error: "সঠিক স্ক্রিনশট ছবি সিলেক্ট করুন (সর্বোচ্চ 1.5MB)।" } };
  }

  const [userDoc, taskDoc] = await Promise.all([
    getFirestoreDoc(adminToken, `users/${encodeURIComponent(uid)}`),
    getFirestoreDoc(adminToken, `tasks/${encodeURIComponent(taskId)}`)
  ]);

  if (!userDoc || !userDoc.fields) {
    return { status: 404, body: { success: false, error: "ইউজার অ্যাকাউন্ট পাওয়া যায়নি।" } };
  }
  const uFields = userDoc.fields;
  if (fsVal(uFields.isBlocked, false) || fsVal(uFields.isSuspended, false)) {
    return { status: 403, body: { success: false, error: "আপনার অ্যাকাউন্টটি সাসপেন্ড করা হয়েছে।" } };
  }

  if (!taskDoc || !taskDoc.fields) {
    return { status: 404, body: { success: false, error: "এই টাস্কটি আর চালু নেই।" } };
  }
  const tFields = taskDoc.fields;
  const taskTitle = String(fsVal(tFields.title, "Task"));
  const rewardTaka = Number(fsVal(tFields.rewardTaka, 0)) || 0;
  const rewardCoins = Math.round(rewardTaka * 10000);
  const workerLimit = Number(fsVal(tFields.workerLimit, 0)) || 0;

  if (rewardCoins <= 0) {
    return { status: 400, body: { success: false, error: "এই টাস্কের রিওয়ার্ড কনফিগার করা নেই।" } };
  }

  // Check existing submissions for this task (duplicate user, duplicate proofNotes & worker limit)
  const taskSubs = await queryFirestoreEq(adminToken, "submissions", "taskId", taskId, 300);
  let approvedCount = 0;
  for (const s of taskSubs) {
    const sf = s.fields || {};
    const sUid = String(fsVal(sf.userId, ""));
    const sNotes = String(fsVal(sf.proofNotes, "")).trim().toLowerCase();
    const sStatus = String(fsVal(sf.status, ""));
    if (sStatus === "Approved") approvedCount++;
    if (sUid === uid) {
      return { status: 409, body: { success: false, error: "⚠️ আপনি ইতিমধ্যে এই কাজটি জমা দিয়েছেন!" } };
    }
    if (sNotes && sNotes === proofNotes.toLowerCase()) {
      return { status: 409, body: { success: false, error: "⚠️ এই ইমেইল বা নম্বরটি দিয়ে ইতিমধ্যে এই টাস্কে কাজ জমা দেওয়া হয়েছে!" } };
    }
  }
  if (workerLimit > 0 && approvedCount >= workerLimit) {
    return { status: 400, body: { success: false, error: "⚠️ দুঃখিত, এই টাস্কটির জন্য নির্ধারিত ইউজার লিমিট পূর্ণ হয়ে গেছে!" } };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const bdDate = new Date(now.getTime() + 6 * 3600 * 1000);
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const h24 = bdDate.getUTCHours();
  const h12 = String(h24 % 12 || 12).padStart(2, "0");
  const mins = String(bdDate.getUTCMinutes()).padStart(2, "0");
  const ampm = h24 >= 12 ? "PM" : "AM";
  const submittedTime = `${bdDate.getUTCDate()} ${months[bdDate.getUTCMonth()]} ${bdDate.getUTCFullYear()}, ${h12}:${mins} ${ampm}`;

  const subId = `sub_${uid.slice(0, 8)}_${taskId.slice(0, 8)}_${Date.now()}`;
  const subPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/submissions/${subId}`;

  await commitWrites(adminToken, [{
    update: {
      name: subPath,
      fields: {
        taskId: { stringValue: taskId },
        taskTitle: { stringValue: taskTitle },
        userId: { stringValue: uid },
        userName: { stringValue: String(fsVal(uFields.name, "User")) },
        userEmail: { stringValue: String(fsVal(uFields.email, decodedEmail || "")) },
        userInviteCode: { stringValue: String(fsVal(uFields.myInviteCode, "")) },
        rewardTaka: { doubleValue: rewardTaka },
        rewardCoins: { integerValue: String(rewardCoins) },
        proofNotes: { stringValue: proofNotes },
        proofImage: { stringValue: proofImage },
        submittedTime: { stringValue: submittedTime },
        userIP: { stringValue: clientIp || "Unknown" },
        submissionType: { stringValue: "manual" },
        status: { stringValue: "Pending" },
        createdAt: { timestampValue: nowIso }
      }
    }
  }]);

  return {
    status: 200,
    body: {
      success: true,
      subId,
      message: "আপনার প্রুফ সফলভাবে জমা হয়েছে! অ্যাডমিন অনুমোদন করার সাথে সাথে কয়েন যোগ হবে।"
    }
  };
}

const universalHandler = async (req, res) => {
  if (res && typeof res.setHeader === "function") {
    res.setHeader("Access-Control-Allow-Origin", "*");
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
    } else if (action === "get_challenge_leaderboards") {
      result = await handleGetChallengeLeaderboards(adminToken);
    } else if (action === "submit_task_proof") {
      result = await handleSubmitTaskProof(uid, decoded.email, body, adminToken, clientIp);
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
