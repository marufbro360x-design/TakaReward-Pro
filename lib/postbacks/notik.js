const { traceAndHoldP2PChargeback } = require("./_chargeback-p2p");
// Universal Serverless Auto-Postback Handler for NoTik Offerwall (notik.me)
// File Location in GitHub Repo: api/notik-postback.js
// Live Postback URL to set in NoTik App Settings:
// https://www.takarewardpro.com/api/notik-postback
// (NoTik automatically appends ?pub_id=...&app_id=...&user_id=...&amount=...&payout=...&txn_id=...&hash=...)

const crypto = require('crypto');

const FIREBASE_PROJECT_ID = "takareward-bd";
const NOTIK_APP_ID = process.env.NOTIK_APP_ID || "CID5mMhWxN";
const NOTIK_PUB_ID = process.env.NOTIK_PUB_ID || "CuAPUx";
const NOTIK_API_SECRET = (process.env.NOTIK_API_SECRET || process.env.NOTIK_APP_SECRET || "").trim();

// TakaReward Pro Standard: $1.00 USD = 600,000 Coins = ৳60 BDT (10,000 Coins = ৳1 BDT)
// On NoTik App Settings, Payout Ratio is set to 600000 with Round-off ON.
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

function hmacSha1Hex(str, secret) {
  return crypto.createHmac("sha1", String(secret)).update(String(str)).digest("hex").toLowerCase();
}

function timingSafeHexEqual(a, b) {
  const strA = String(a || "").toLowerCase();
  const strB = String(b || "").toLowerCase();
  if (!strA || strA.length !== strB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(strA, "utf8"), Buffer.from(strB, "utf8"));
  } catch (e) {
    return false;
  }
}

// Verify NoTik HMAC-SHA1 signature per official PHP spec:
// $urlWithoutHash = substr($url, 0, -strlen("&hash=$hash"));
// $generatedHash = hash_hmac("sha1", $urlWithoutHash, $secretKey);
function verifyNotikSignature(rawReqUrl, headers, providedHash, secret) {
  if (!secret || !providedHash) return false;
  const rawPath = String(rawReqUrl || "");
  const suffixAmp = `&hash=${providedHash}`;
  const suffixQ = `?hash=${providedHash}`;

  let pathWithoutHash = rawPath;
  if (rawPath.toLowerCase().endsWith(suffixAmp.toLowerCase())) {
    pathWithoutHash = rawPath.slice(0, -suffixAmp.length);
  } else if (rawPath.toLowerCase().endsWith(suffixQ.toLowerCase())) {
    pathWithoutHash = rawPath.slice(0, -suffixQ.length);
  } else {
    pathWithoutHash = rawPath.replace(/([&?])hash=[^&]*/i, (m, p1) => (p1 === "?" ? "?" : "")).replace(/\?&/, "?").replace(/[?&]$/, "");
  }

  // Build RFC 1738 (+ for spaces) & %20 path variants because Vercel edge may normalize %20 vs +
  const pathVariants = new Set([
    pathWithoutHash,
    pathWithoutHash.replace(/%20/gi, "+"),
    pathWithoutHash.replace(/\+/g, "%20")
  ]);
  try {
    // Also test RFC 1738 re-encoded query params while preserving exact key order
    const qIdx = pathWithoutHash.indexOf("?");
    if (qIdx !== -1) {
      const baseP = pathWithoutHash.slice(0, qIdx);
      const qStr = pathWithoutHash.slice(qIdx + 1);
      const rfc1738Query = qStr.split("&").map(part => {
        const eq = part.indexOf("=");
        if (eq === -1) return part;
        const k = part.slice(0, eq);
        const v = part.slice(eq + 1);
        const decoded = decodeURIComponent(v.replace(/\+/g, " "));
        const enc = encodeURIComponent(decoded).replace(/%20/g, "+").replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
        return `${k}=${enc}`;
      }).join("&");
      pathVariants.add(`${baseP}?${rfc1738Query}`);
    }
  } catch (e) {}

  const proto = String((headers && (headers["x-forwarded-proto"] || headers["X-Forwarded-Proto"])) || "https").split(",")[0].trim();
  const host = String((headers && (headers["x-forwarded-host"] || headers["host"] || headers["Host"])) || "www.takarewardpro.com").split(",")[0].trim();

  const origins = [
    `${proto}://${host}`,
    `https://${host}`,
    `https://www.takarewardpro.com`,
    `https://takarewardpro.com`,
    `http://${host}`
  ];

  const candidateUrls = new Set();
  for (const pv of pathVariants) {
    if (/^https?:\/\//i.test(pv)) {
      candidateUrls.add(pv);
    } else {
      for (const orig of origins) {
        candidateUrls.add(`${orig}${pv}`);
      }
    }
  }

  for (const urlCandidate of candidateUrls) {
    const expected = hmacSha1Hex(urlCandidate, secret);
    if (timingSafeHexEqual(expected, providedHash)) {
      return true;
    }
  }
  console.warn(`[NoTik Hash Debug] rawPath=${rawPath} | host=${host} | proto=${proto} | provided=${providedHash.slice(0, 10)}... | secretLen=${secret.length}`);
  return false;
}

// =========================================================================
// TARGETED REFERRAL ACTIVATION (1st Task -> Active) + 10% LIFETIME COMMISSION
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
        const match = Array.isArray(rows) ? rows.find(r => r && r.document && r.document.name) : null;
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

async function processNotikPostback(params, rawReqUrl, headers) {
  const pubId = String(params.pub_id || "").trim();
  const appId = String(params.app_id || "").trim();
  const userId = String(params.user_id || params.userId || "").trim();
  const offerId = String(params.offer_id || "notik_offer").trim();
  const offerName = String(params.offer_name || "NoTik Offer").trim();
  const eventId = String(params.event_id || "").trim();
  const eventName = String(params.event_name || "").trim();
  const rawTxnId = String(params.txn_id || "").trim();
  const rewardedTxnId = String(params.rewarded_txn_id || "").trim();
  const amountRaw = String(params.amount !== undefined ? params.amount : "0").trim();
  const payoutRaw = String(params.payout !== undefined ? params.payout : "0").trim();
  const conversionIp = String(params.conversion_ip || "").trim();
  const providedHash = String(params.hash || "").trim();

  if (!userId) {
    return { status: 400, text: "0" };
  }

  if (!NOTIK_API_SECRET) {
    throw new Error("Missing NOTIK_API_SECRET in Vercel Environment Variables");
  }

  // Optional App/Pub ID sanity check if sent
  if (appId && NOTIK_APP_ID && appId !== NOTIK_APP_ID) {
    console.warn(`[NoTik Postback] app_id mismatch: got=${appId}, expected=${NOTIK_APP_ID}`);
    return { status: 403, text: "0" };
  }
  if (pubId && NOTIK_PUB_ID && pubId !== NOTIK_PUB_ID) {
    console.warn(`[NoTik Postback] pub_id mismatch: got=${pubId}, expected=${NOTIK_PUB_ID}`);
    return { status: 403, text: "0" };
  }

  // 1. Mandatory HMAC-SHA1 Full-URL Signature Verification
  if (!providedHash || !verifyNotikSignature(rawReqUrl, headers, providedHash, NOTIK_API_SECRET)) {
    console.warn(`[NoTik Postback] Invalid HMAC-SHA1 hash for user_id=${userId}, txn_id=${rawTxnId}`);
    return { status: 403, text: "0" };
  }

  // 2. Calculate Coins & Chargeback Detection
  // On chargebacks, NoTik sends negative amount & payout and sets rewarded_txn_id.
  const amountNum = parseFloat(amountRaw) || 0;
  const payoutUsd = parseFloat(payoutRaw) || 0;
  const isReversed = amountNum < 0 || payoutUsd < 0 || Boolean(rewardedTxnId);

  let baseCoins = Math.round(Math.abs(amountNum));
  if (baseCoins <= 0 && Math.abs(payoutUsd) > 0) {
    baseCoins = Math.round(Math.abs(payoutUsd) * COINS_PER_USD);
  }
  if (baseCoins <= 0) {
    baseCoins = 6000; // Fallback (৳0.60) for zero-amount test postbacks
  }

  const finalCoinsDelta = isReversed ? -Math.abs(baseCoins) : Math.abs(baseCoins);
  const takaAmount = parseFloat((Math.abs(baseCoins) / 10000).toFixed(2));
  const transId = rawTxnId || `nt_${userId}_${Date.now()}`;
  const docId = `nt_${transId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  const adminToken = await getGoogleAdminToken();

  // 3. Deduplication Check (Return HTTP 200 "1" on duplicate per NoTik docs)
  const existingLog = await getFirestoreDoc(adminToken, `notik_logs/${docId}`);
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
  const logDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notik_logs/${docId}`;
  const notifDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/${docId}_n`;
  const displayOfferTitle = eventName ? `${offerName} (${eventName})` : offerName;

  const userFieldTransforms = [
    { fieldPath: "coins", increment: { integerValue: String(finalCoinsDelta) } },
    { fieldPath: "totalNotikEarnings", increment: { integerValue: String(finalCoinsDelta) } },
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
            lastChargebackSource: { stringValue: "NoTik" },
            lastChargebackOffer: { stringValue: String(displayOfferTitle || "NoTik Offer").slice(0, 120) },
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
            rewardedTxnId: { stringValue: rewardedTxnId },
            offerId: { stringValue: offerId },
            offerName: { stringValue: displayOfferTitle },
            eventId: { stringValue: eventId },
            eventName: { stringValue: eventName },
            payoutUsd: { doubleValue: Math.abs(payoutUsd) },
            amountRaw: { stringValue: amountRaw },
            coins: { integerValue: String(finalCoinsDelta) },
            currencyAmount: { integerValue: String(finalCoinsDelta) },
            taka: { doubleValue: takaAmount },
            status: { stringValue: isReversed ? "reversed" : "credited" },
            type: { stringValue: isReversed ? "2" : "1" },
            userIp: { stringValue: conversionIp },
            provider: { stringValue: "NoTik" },
            createdAt: { timestampValue: nowIso }
          }
        }
      },
      {
        update: {
          name: notifDocPath,
          fields: {
            userId: { stringValue: userId },
            title: { stringValue: isReversed ? "⚠️ NoTik Offer Reversal" : "🎉 NoTik Offer Completed!" },
            message: {
              stringValue: isReversed
                ? `NoTik offer (${displayOfferTitle}) was reversed and ${Math.abs(baseCoins).toLocaleString()} Coins were adjusted.`
                : `Congratulations! You completed the NoTik offer (${displayOfferTitle}) and earned +${Math.abs(baseCoins).toLocaleString()} Coins!`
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
    console.error("[NoTik Postback Commit Error]", errText);
    return { status: 500, text: "0" };
  }

  if (!isReversed && finalCoinsDelta > 0) {
    await processReferralUnlockAndCommission(adminToken, userId, finalCoinsDelta, "NoTik", docId, displayOfferTitle);
  } else if (isReversed) {
    await traceAndHoldP2PChargeback({ adminToken, projectId: FIREBASE_PROJECT_ID, senderId: userId, chargebackCoins: Math.abs(baseCoins), sourceName: "NoTik", offerName: displayOfferTitle, logDocId: docId });
  }

  console.log(`[NoTik Postback OK] User=${userId}, Txn=${transId}, Coins=${finalCoinsDelta}, Offer=${displayOfferTitle}`);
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

      if (!merged.user_id && !merged.userId) {
        return res.status(200).send("OK - TakaReward Pro NoTik S2S Postback Endpoint Active");
      }

      const result = await processNotikPostback(merged, reqOrEvent.url || "", reqOrEvent.headers || {});
      return res.status(result.status).send(result.text);
    } catch (err) {
      console.error("[NoTik Postback Fatal]", err);
      return res.status(500).send("0");
    }
  }

  // Netlify fallback
  try {
    const queryParams = reqOrEvent.queryStringParameters || {};
    const bodyParams = reqOrEvent.body ? JSON.parse(reqOrEvent.body) : {};
    const merged = { ...queryParams, ...bodyParams };
    if (!merged.user_id && !merged.userId) {
      return { statusCode: 200, body: "OK - TakaReward Pro NoTik S2S Postback Endpoint Active" };
    }
    const rawUrl = reqOrEvent.rawUrl ? new URL(reqOrEvent.rawUrl).pathname + new URL(reqOrEvent.rawUrl).search : "";
    const result = await processNotikPostback(merged, rawUrl, reqOrEvent.headers || {});
    return { statusCode: result.status, body: result.text };
  } catch (err) {
    return { statusCode: 500, body: "0" };
  }
};

module.exports = universalHandler;
module.exports.handler = universalHandler;
module.exports._verifyNotikSignature = verifyNotikSignature;
