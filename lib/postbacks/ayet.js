const { traceAndHoldP2PChargeback } = require("./_chargeback-p2p");
// Universal Serverless Auto-Postback Handler for ayeT-Studios Offerwall (ayet.io)
// File Location in GitHub Repo: lib/postbacks/ayet.js (routed via api/postback.js + vercel.json)
// Live Callback URL in ayeT-Studios Placement #27010 (Adslot #32206):
// https://www.takarewardpro.com/api/ayet-postback?transaction_id={transaction_id}&external_identifier={external_identifier}&currency_amount={currency_amount}&payout_usd={payout_usd}&offer_id={offer_id}&offer_name={offer_name}&is_chargeback={is_chargeback}&callback_type={callback_type}&ip={ip}

const crypto = require("crypto");

const FIREBASE_PROJECT_ID = "takareward-bd";
const AYET_API_KEY = (process.env.AYET_API_KEY || "").trim();

// TakaReward Pro Standard: $1.00 USD = 600,000 Coins = ৳60 BDT (10,000 Coins = ৳1 BDT)
// On ayeT-Studios Adslot #32206, Conversion Rate is set to $1 = 600000 (No decimals).
const COINS_PER_USD = 600000;

const SERVICE_ACCOUNT = {
  client_email: process.env.FIREBASE_CLIENT_EMAIL || "",
  private_key: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  project_id: FIREBASE_PROJECT_ID
};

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
    throw new Error("Failed to get Google Admin Token: " + JSON.stringify(tokenData));
  }
  return tokenData.access_token;
}

async function getFirestoreDoc(token, path) {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { "Authorization": `Bearer ${token}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Firestore GET ${path} failed with status ${res.status}`);
  }
  return await res.json();
}

function hmacSha256Hex(str, secret) {
  return crypto.createHmac("sha256", String(secret)).update(String(str)).digest("hex").toLowerCase();
}

function timingSafeHexEqual(a, b) {
  const strA = String(a || "").trim().toLowerCase();
  const strB = String(b || "").trim().toLowerCase();
  if (!strA || strA.length !== strB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(strA, "utf8"), Buffer.from(strB, "utf8"));
  } catch (e) {
    return false;
  }
}

function encodeRfc1738(str) {
  return encodeURIComponent(String(str))
    .replace(/%20/g, "+")
    .replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function encodeRfc3986(str) {
  return encodeURIComponent(String(str))
    .replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

// Verify ayeT-Studios HMAC-SHA256 signature from header X-Ayetstudios-Security-Hash:
// Official spec: sort all query params alphabetically by key, build URL-encoded query string (PHP http_build_query),
// compute HMAC-SHA256 hex digest using Publisher API Key.
function verifyAyetSignature(queryParams, rawReqUrl, providedHash, apiKey) {
  if (!apiKey || !providedHash) return false;

  const cleanEntries = {};
  if (queryParams && typeof queryParams === "object") {
    for (const [k, v] of Object.entries(queryParams)) {
      if (k.toLowerCase() === "net") continue;
      cleanEntries[k] = Array.isArray(v) ? String(v[0] ?? "") : String(v ?? "");
    }
  }

  const sortedKeys = Object.keys(cleanEntries).sort();
  const candidates = new Set();

  // Variant 1: PHP http_build_query (RFC 1738: spaces as '+')
  candidates.add(
    sortedKeys.map((k) => `${encodeRfc1738(k)}=${encodeRfc1738(cleanEntries[k])}`).join("&")
  );
  // Variant 2: RFC 3986 (spaces as '%20')
  candidates.add(
    sortedKeys.map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(cleanEntries[k])}`).join("&")
  );
  // Variant 3: Standard URLSearchParams serialization
  const usp = new URLSearchParams();
  for (const k of sortedKeys) {
    usp.append(k, cleanEntries[k]);
  }
  candidates.add(usp.toString());

  // Variant 4: Raw query pairs sorted alphabetically (preserving original wire encoding)
  try {
    const rawStr = String(rawReqUrl || "");
    const qIdx = rawStr.indexOf("?");
    if (qIdx !== -1) {
      const rawPairs = rawStr
        .slice(qIdx + 1)
        .split("&")
        .filter(Boolean)
        .map((part) => {
          const eq = part.indexOf("=");
          const k = eq === -1 ? part : part.slice(0, eq);
          const v = eq === -1 ? "" : part.slice(eq + 1);
          return { k, v };
        })
        .filter((p) => p.k.toLowerCase() !== "net")
        .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
      candidates.add(rawPairs.map((p) => `${p.k}=${p.v}`).join("&"));
    }
  } catch (e) {}

  for (const candidate of candidates) {
    const expected = hmacSha256Hex(candidate, apiKey);
    if (timingSafeHexEqual(expected, providedHash)) {
      return true;
    }
  }

  console.warn(
    `[ayeT Hash Debug] keys=${sortedKeys.join(",")} | provided=${String(providedHash).slice(0, 12)}... | keyLen=${apiKey.length}`
  );
  return false;
}

// =========================================================================
// TARGETED REFERRAL ACTIVATION (1st Task -> Active) + 10% LIFETIME COMMISSION
// + DAILY CHALLENGE + PUBLIC LIVE ACTIVITY FEED
// =========================================================================
function getChallengeBdDateKey(ms = Date.now()) {
  const bd = new Date(ms + 6 * 3600 * 1000);
  return bd.toISOString().slice(0, 10);
}

function getChallengeBdWeekKey(ms = Date.now()) {
  const bd = new Date(ms + 6 * 3600 * 1000);
  const d = new Date(Date.UTC(bd.getUTCFullYear(), bd.getUTCMonth(), bd.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

async function processReferralUnlockAndCommission(adminToken, userId, earnedCoins, providerName, txId, offerTitle = "") {
  try {
    const positiveCoins = Math.round(Number(earnedCoins) || 0);
    if (!userId || positiveCoins <= 0) return;

    const baseUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
    const userRes = await fetch(`${baseUrl}/users/${encodeURIComponent(userId)}`, {
      method: "GET",
      headers: { "Authorization": `Bearer ${adminToken}` }
    });
    if (!userRes.ok) return;
    const userDoc = await userRes.json();
    const uFields = userDoc && userDoc.fields;
    if (!uFields) return;

    const todayBdKey = getChallengeBdDateKey();
    const weekBdKey = getChallengeBdWeekKey();
    const nowIso = new Date().toISOString();
    const userDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${userId}`;

    // 1. Update User's Real-Time Daily Challenge Earnings (BD UTC+6)
    try {
      const prevDailyDate = (uFields.dailyEarnedDate && uFields.dailyEarnedDate.stringValue) ? uFields.dailyEarnedDate.stringValue.trim() : "";
      const prevDailyCoins = Number((uFields.dailyEarnedCoins && (uFields.dailyEarnedCoins.integerValue || uFields.dailyEarnedCoins.doubleValue)) || 0) || 0;
      const nextDailyCoins = (prevDailyDate === todayBdKey) ? (prevDailyCoins + positiveCoins) : positiveCoins;

      await fetch(`${baseUrl}:commit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${adminToken}`
        },
        body: JSON.stringify({
          writes: [{
            update: {
              name: userDocPath,
              fields: {
                dailyEarnedDate: { stringValue: todayBdKey },
                dailyEarnedCoins: { integerValue: String(nextDailyCoins) }
              }
            },
            updateMask: { fieldPaths: ["dailyEarnedDate", "dailyEarnedCoins"] }
          }]
        })
      });
    } catch (dailyErr) {
      console.warn(`[${providerName} Daily Challenge Update Notice]`, dailyErr && dailyErr.message ? dailyErr.message : dailyErr);
    }

    // 1B. Publish sanitized Live Earnings event to public_activity (zero PII)
    try {
      const rawUName = (uFields.name && uFields.name.stringValue) ? uFields.name.stringValue.trim() : "Member";
      const firstWord = rawUName.split(/\s+/)[0].replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, "").slice(0, 7) || "Member";
      const maskedName = firstWord.length > 3 ? (firstWord.slice(0, 4) + "***") : (firstWord + "***");
      const rawUPhoto = (uFields.photoURL && uFields.photoURL.stringValue) ? uFields.photoURL.stringValue.trim() : "";
      const safeUPhoto = (rawUPhoto && (/^(\.?\/assets\/avatars\/|https:\/\/|data:image\/)/i.test(rawUPhoto)) && rawUPhoto.length <= 120000) ? rawUPhoto : "";
      const presetMatch = safeUPhoto.match(/avatar-([1-8])\.webp/i);
      const avatarIdx = presetMatch ? parseInt(presetMatch[1], 10) : ((Math.abs(String(userId).split("").reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0)) % 8) + 1);
      const safeActId = String(txId || `${providerName}_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
      const actDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/public_activity/${safeActId}`;
      const cleanOffer = String(offerTitle || `${providerName} Offer`).trim().slice(0, 80);
      await fetch(`${baseUrl}:commit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${adminToken}`
        },
        body: JSON.stringify({
          writes: [{
            update: {
              name: actDocPath,
              fields: {
                type: { stringValue: "earn" },
                userName: { stringValue: maskedName },
                source: { stringValue: String(providerName) },
                offerName: { stringValue: cleanOffer },
                amountTaka: { doubleValue: Number((positiveCoins / 10000).toFixed(2)) },
                coins: { integerValue: String(positiveCoins) },
                avatarIdx: { integerValue: String(avatarIdx) },
                photoURL: { stringValue: safeUPhoto || `/assets/avatars/avatar-${avatarIdx}.webp` },
                createdAt: { timestampValue: nowIso }
              }
            }
          }]
        })
      });
    } catch (pubActErr) {}

    // 2. Targeted Referral Unlock + 10% Lifetime Commission + Weekly Affiliate Challenge Tracking
    const referredByCode = (uFields.referredBy && uFields.referredBy.stringValue) ? uFields.referredBy.stringValue.trim() : "";
    let referrerUid = (uFields.referredByUid && uFields.referredByUid.stringValue) ? uFields.referredByUid.stringValue.trim() : "";

    if (!referrerUid && !referredByCode) return;

    if (!referrerUid && referredByCode) {
      const qRes = await fetch(`${baseUrl}:runQuery`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${adminToken}`
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: "users" }],
            where: {
              fieldFilter: {
                field: { fieldPath: "myInviteCode" },
                op: "EQUAL",
                value: { stringValue: referredByCode }
              }
            },
            limit: 1
          }
        })
      });
      if (qRes.ok) {
        const rows = await qRes.json();
        const match = Array.isArray(rows) ? rows.find((r) => r && r.document && r.document.name) : null;
        if (match) referrerUid = match.document.name.split("/").pop();
      }
    }

    if (!referrerUid || referrerUid === userId) return;

    const alreadyActivated = Boolean(uFields.referralActivated && uFields.referralActivated.booleanValue === true);
    const isFirstActivation = !alreadyActivated;
    const unlockBonus = 0; // Active 10k unlock bonus disabled (anti-self-referral)
    const commissionCoins = Math.round(positiveCoins * 0.10);
    const totalReferrerCredit = unlockBonus + commissionCoins;
    if (!isFirstActivation && totalReferrerCredit <= 0) return;

    const referrerDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${referrerUid}`;
    const safeTx = String(txId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
    const notifDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/ref_${safeTx}`;
    const friendName = (uFields.name && uFields.name.stringValue) ? uFields.name.stringValue : "Your referred friend";

    let nextWeeklyTeamCoins = positiveCoins;
    let nextWeeklyActiveRefs = isFirstActivation ? 1 : 0;
    try {
      const refGetRes = await fetch(`${baseUrl}/users/${encodeURIComponent(referrerUid)}`, {
        method: "GET",
        headers: { "Authorization": `Bearer ${adminToken}` }
      });
      if (refGetRes.ok) {
        const refDoc = await refGetRes.json();
        const rFields = refDoc && refDoc.fields ? refDoc.fields : {};
        const prevWeekKey = (rFields.weeklyChallengeKey && rFields.weeklyChallengeKey.stringValue) ? rFields.weeklyChallengeKey.stringValue.trim() : "";
        const prevWeekTeamCoins = Number((rFields.weeklyTeamEarnedCoins && (rFields.weeklyTeamEarnedCoins.integerValue || rFields.weeklyTeamEarnedCoins.doubleValue)) || 0) || 0;
        const prevWeekRefs = Number((rFields.weeklyActiveReferrals && (rFields.weeklyActiveReferrals.integerValue || rFields.weeklyActiveReferrals.doubleValue)) || 0) || 0;
        if (prevWeekKey === weekBdKey) {
          nextWeeklyTeamCoins = prevWeekTeamCoins + positiveCoins;
          nextWeeklyActiveRefs = prevWeekRefs + (isFirstActivation ? 1 : 0);
        }
      }
    } catch (rwErr) {}

    const refTransforms = [];
    if (totalReferrerCredit > 0) {
      refTransforms.push(
        { fieldPath: "coins", increment: { integerValue: String(totalReferrerCredit) } },
        { fieldPath: "referralCommissionEarned", increment: { integerValue: String(totalReferrerCredit) } }
      );
    }
    if (isFirstActivation) {
      refTransforms.push({ fieldPath: "referralCount", increment: { integerValue: "1" } });
    }

    const writes = [];
    if (isFirstActivation) {
      const activateWrite = {
        update: {
          name: userDocPath,
          fields: {
            referralActivated: { booleanValue: true },
            referralActivatedAt: { timestampValue: nowIso },
            referredByUid: { stringValue: referrerUid }
          }
        },
        updateMask: { fieldPaths: ["referralActivated", "referralActivatedAt", "referredByUid"] }
      };
      if (commissionCoins > 0) {
        activateWrite.updateTransforms = [
          { fieldPath: "referralCommissionGeneratedByMe", increment: { integerValue: String(commissionCoins) } }
        ];
      }
      writes.push(activateWrite);
    } else if (commissionCoins > 0) {
      writes.push({
        transform: {
          document: userDocPath,
          fieldTransforms: [
            { fieldPath: "referralCommissionGeneratedByMe", increment: { integerValue: String(commissionCoins) } }
          ]
        }
      });
    }

    writes.push({
      update: {
        name: referrerDocPath,
        fields: {
          weeklyChallengeKey: { stringValue: weekBdKey },
          weeklyTeamEarnedCoins: { integerValue: String(nextWeeklyTeamCoins) },
          weeklyActiveReferrals: { integerValue: String(nextWeeklyActiveRefs) }
        }
      },
      updateMask: { fieldPaths: ["weeklyChallengeKey", "weeklyTeamEarnedCoins", "weeklyActiveReferrals"] }
    });

    if (refTransforms.length > 0) {
      writes.push({
        transform: {
          document: referrerDocPath,
          fieldTransforms: refTransforms
        }
      });
    }

    const msgParts = [];
    if (isFirstActivation) {
      msgParts.push(`🎉 ${friendName} completed their 1st ${providerName} task and became an Active Referral!`);
    }
    if (commissionCoins > 0) {
      msgParts.push(`Earned +${commissionCoins.toLocaleString()} Coins (10% commission) from ${providerName}.`);
    }

    writes.push({
      update: {
        name: notifDocPath,
        fields: {
          userId: { stringValue: referrerUid },
          title: { stringValue: isFirstActivation ? "🔥 New Active Referral & 10% Commission!" : "💸 10% Referral Commission!" },
          message: { stringValue: msgParts.join(" ") },
          type: { stringValue: "referral" },
          commissionCoins: { integerValue: String(commissionCoins) },
          fromUserId: { stringValue: userId },
          read: { booleanValue: false },
          time: { stringValue: "Just now" },
          createdAt: { timestampValue: nowIso }
        }
      }
    });

    const commitRes = await fetch(`${baseUrl}:commit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${adminToken}`
      },
      body: JSON.stringify({ writes })
    });

    if (!commitRes.ok) {
      const errTxt = await commitRes.text();
      console.warn(`[${providerName} Referral Commit Notice]`, errTxt);
    }
  } catch (err) {
    console.warn(`[${providerName} Referral Error]`, err && err.message ? err.message : err);
  }
}

async function processAyetPostback(params, rawReqUrl, headers) {
  const userId = String(params.external_identifier || params.uid || params.user_id || "").trim();
  const rawTxnId = String(params.transaction_id || "").trim();
  const offerId = String(params.offer_id || "ayet_offer").trim();
  const offerName = String(params.offer_name || "ayeT-Studios Offer").trim();
  const amountRaw = String(params.currency_amount !== undefined ? params.currency_amount : "0").trim();
  const payoutRaw = String(params.payout_usd !== undefined ? params.payout_usd : "0").trim();
  const isChargebackRaw = String(params.is_chargeback || "").trim().toLowerCase();
  const callbackType = String(params.callback_type || "").trim().toLowerCase();
  const userIp = String(params.ip || "").trim();

  if (!userId) {
    return { status: 400, text: "0" };
  }

  if (!AYET_API_KEY) {
    throw new Error("Missing AYET_API_KEY in Vercel Environment Variables");
  }

  // 1. Mandatory HMAC-SHA256 Signature Verification (Header: X-Ayetstudios-Security-Hash)
  const lowerHeaders = {};
  if (headers && typeof headers === "object") {
    for (const [hk, hv] of Object.entries(headers)) {
      lowerHeaders[hk.toLowerCase()] = Array.isArray(hv) ? hv[0] : hv;
    }
  }
  const providedHash = String(lowerHeaders["x-ayetstudios-security-hash"] || "").trim();
  if (!providedHash || !verifyAyetSignature(params, rawReqUrl, providedHash, AYET_API_KEY)) {
    console.warn(`[ayeT Postback] Invalid HMAC-SHA256 hash for user=${userId}, txn=${rawTxnId}`);
    return { status: 403, text: "0" };
  }

  // 2. Calculate Coins & Chargeback Detection
  const amountNum = parseFloat(amountRaw) || 0;
  const payoutUsd = parseFloat(payoutRaw) || 0;
  const isReversed =
    isChargebackRaw === "1" ||
    isChargebackRaw === "true" ||
    callbackType === "chargeback" ||
    callbackType === "reversal" ||
    amountNum < 0 ||
    payoutUsd < 0 ||
    rawTxnId.toLowerCase().startsWith("r-");

  let baseCoins = Math.round(Math.abs(amountNum));
  if (baseCoins <= 0 && Math.abs(payoutUsd) > 0) {
    baseCoins = Math.round(Math.abs(payoutUsd) * COINS_PER_USD);
  }
  if (baseCoins <= 0) {
    baseCoins = 6000; // Fallback (৳0.60) for zero-amount test postbacks
  }

  const finalCoinsDelta = isReversed ? -Math.abs(baseCoins) : Math.abs(baseCoins);
  const takaAmount = parseFloat((Math.abs(baseCoins) / 10000).toFixed(2));
  const transId = rawTxnId || `ayet_${userId}_${Date.now()}`;
  const cleanTrans = transId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const docId = isReversed && !cleanTrans.toLowerCase().startsWith("r-")
    ? `ayet_${cleanTrans}_rev`
    : `ayet_${cleanTrans}`;

  const adminToken = await getGoogleAdminToken();

  // 3. Deduplication Check (Always return HTTP 200 on duplicate per ayeT docs)
  const existingLog = await getFirestoreDoc(adminToken, `ayet_logs/${docId}`);
  if (existingLog) {
    const existingStatus = existingLog.fields?.status?.stringValue || "credited";
    if (!isReversed || existingStatus === "reversed") {
      return { status: 200, text: "1" };
    }
  }

  // 4. Commit Credit/Debit to User + Log + Notification
  const nowIso = new Date().toISOString();
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const userDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${userId}`;
  const logDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/ayet_logs/${docId}`;
  const notifDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/${docId}_n`;

  const userFieldTransforms = [
    { fieldPath: "coins", increment: { integerValue: String(finalCoinsDelta) } },
    { fieldPath: "totalAyetEarnings", increment: { integerValue: String(finalCoinsDelta) } },
    { fieldPath: "totalOfferwallEarnings", increment: { integerValue: String(finalCoinsDelta) } }
  ];
  if (isReversed) {
    userFieldTransforms.push(
      { fieldPath: "chargebackCount", increment: { integerValue: "1" } },
      { fieldPath: "chargebackCoins", increment: { integerValue: String(Math.abs(baseCoins)) } }
    );
  }

  const userWrite = isReversed
    ? {
        update: {
          name: userDocPath,
          fields: {
            chargebackRisk: { booleanValue: true },
            lastChargebackAt: { timestampValue: nowIso },
            lastChargebackSource: { stringValue: "ayeT-Studios" },
            lastChargebackOffer: { stringValue: String(offerName || "ayeT-Studios Offer").slice(0, 120) },
            lastChargebackCoins: { integerValue: String(Math.abs(baseCoins)) }
          }
        },
        updateMask: {
          fieldPaths: ["chargebackRisk", "lastChargebackAt", "lastChargebackSource", "lastChargebackOffer", "lastChargebackCoins"]
        },
        updateTransforms: userFieldTransforms
      }
    : {
        transform: {
          document: userDocPath,
          fieldTransforms: userFieldTransforms
        }
      };

  const commitPayload = {
    writes: [
      userWrite,
      {
        update: {
          name: logDocPath,
          fields: {
            userId: { stringValue: userId },
            transId: { stringValue: transId },
            offerId: { stringValue: offerId },
            offerName: { stringValue: offerName },
            callbackType: { stringValue: callbackType || (isReversed ? "chargeback" : "conversion") },
            payoutUsd: { doubleValue: Math.abs(payoutUsd) },
            amountRaw: { stringValue: amountRaw },
            coins: { integerValue: String(finalCoinsDelta) },
            currencyAmount: { integerValue: String(finalCoinsDelta) },
            taka: { doubleValue: takaAmount },
            status: { stringValue: isReversed ? "reversed" : "credited" },
            type: { stringValue: isReversed ? "2" : "1" },
            userIp: { stringValue: userIp },
            provider: { stringValue: "ayeT-Studios" },
            createdAt: { timestampValue: nowIso }
          }
        }
      },
      {
        update: {
          name: notifDocPath,
          fields: {
            userId: { stringValue: userId },
            title: { stringValue: isReversed ? "⚠️ ayeT-Studios Offer Reversal" : "🎉 ayeT-Studios Offer Completed!" },
            message: {
              stringValue: isReversed
                ? `ayeT-Studios offer (${offerName}) was reversed and ${Math.abs(baseCoins).toLocaleString()} Coins were adjusted.`
                : `Congratulations! You completed the ayeT-Studios offer (${offerName}) and earned +${Math.abs(baseCoins).toLocaleString()} Coins!`
            },
            time: { stringValue: "Just now" },
            createdAt: { timestampValue: nowIso }
          }
        }
      }
    ]
  };

  const commitRes = await fetch(commitUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${adminToken}`
    },
    body: JSON.stringify(commitPayload)
  });

  if (!commitRes.ok) {
    const errText = await commitRes.text();
    console.error("[ayeT Postback Commit Error]", errText);
    return { status: 500, text: "0" };
  }

  if (!isReversed && finalCoinsDelta > 0) {
    await processReferralUnlockAndCommission(adminToken, userId, finalCoinsDelta, "ayeT-Studios", docId, offerName);
  } else if (isReversed) {
    await traceAndHoldP2PChargeback({
      adminToken,
      projectId: FIREBASE_PROJECT_ID,
      senderId: userId,
      chargebackCoins: Math.abs(baseCoins),
      sourceName: "ayeT-Studios",
      offerName,
      logDocId: docId
    });
  }

  console.log(`[ayeT Postback OK] User=${userId}, Txn=${transId}, Coins=${finalCoinsDelta}, Offer=${offerName}`);
  return { status: 200, text: "1" };
}

const universalHandler = async (reqOrEvent, res) => {
  if (res && typeof res.status === "function") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

    if (reqOrEvent.method === "OPTIONS") {
      return res.status(200).send("1");
    }

    try {
      const queryParams = reqOrEvent.query || {};
      const bodyParams = (reqOrEvent.body && typeof reqOrEvent.body === "object") ? reqOrEvent.body : {};
      const merged = { ...queryParams, ...bodyParams };

      if (!merged.external_identifier && !merged.uid && !merged.user_id) {
        return res.status(200).send("OK - TakaReward Pro ayeT-Studios S2S Postback Endpoint Active");
      }

      const result = await processAyetPostback(merged, reqOrEvent.url || "", reqOrEvent.headers || {});
      return res.status(result.status).send(result.text);
    } catch (err) {
      console.error("[ayeT Postback Fatal]", err);
      return res.status(500).send("0");
    }
  }

  // Netlify fallback
  try {
    const queryParams = reqOrEvent.queryStringParameters || {};
    const bodyParams = reqOrEvent.body ? JSON.parse(reqOrEvent.body) : {};
    const merged = { ...queryParams, ...bodyParams };
    if (!merged.external_identifier && !merged.uid && !merged.user_id) {
      return { statusCode: 200, body: "OK - TakaReward Pro ayeT-Studios S2S Postback Endpoint Active" };
    }
    const rawUrl = reqOrEvent.rawUrl ? new URL(reqOrEvent.rawUrl).pathname + new URL(reqOrEvent.rawUrl).search : "";
    const result = await processAyetPostback(merged, rawUrl, reqOrEvent.headers || {});
    return { statusCode: result.status, body: result.text };
  } catch (err) {
    return { statusCode: 500, body: "0" };
  }
};

module.exports = universalHandler;
module.exports.handler = universalHandler;
module.exports._verifyAyetSignature = verifyAyetSignature;
