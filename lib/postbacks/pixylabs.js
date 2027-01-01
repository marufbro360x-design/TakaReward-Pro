const { traceAndHoldP2PChargeback } = require("./_chargeback-p2p");
// Universal Serverless Auto-Postback Handler for PixyLabs / Skylup (Swaarm) Offerwall
// File Location in GitHub Repo: lib/postbacks/pixylabs.js (routed via api/postback.js + vercel.json)
// Live Callback URL in Skylup Partner Platform (Pub ID 620):
// https://www.takarewardpro.com/api/pixylabs-postback?user_id=#{click.publisher.unique1}&click_id=#{id}&payout_usd=#{payout.theyGetInDollars}&points=#{payout.theyGetPoints}&offer_name=#{offer.name}&offer_id=#{offer.id}

const crypto = require("crypto");

const FIREBASE_PROJECT_ID = "takareward-bd";
const PIXYLABS_POSTBACK_SECRET = (process.env.PIXYLABS_POSTBACK_SECRET || "").trim();

// TakaReward Pro Standard: $1.00 USD = 600,000 Coins = ৳60 BDT (10,000 Coins = ৳1 BDT)
// On PixyLabs (Skylup Pub ID 620), payout_usd is converted at $1.00 = 600,000 Coins.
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

// Optional shared secret verification (if PIXYLABS_POSTBACK_SECRET env var is set)
function verifyPixylabsRequest(params) {
  if (!PIXYLABS_POSTBACK_SECRET) return true;
  const provided = String(params.secret || params.token || params.key || "").trim();
  if (!provided) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(PIXYLABS_POSTBACK_SECRET));
  } catch (e) {
    return provided === PIXYLABS_POSTBACK_SECRET;
  }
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

async function processPixylabsPostback(params, req) {
  if (!verifyPixylabsRequest(params)) {
    return { status: 403, body: "ERROR: Invalid PixyLabs postback secret" };
  }

  const userId = String(params.user_id || params.uid || params.userId || params.subid || "").trim();
  const rawTxnId = String(params.click_id || params.transaction_id || params.txn_id || params.id || "").trim();
  const offerId = String(params.offer_id || params.offerId || "").trim();
  const offerName = String(params.offer_name || params.offerName || params.campaign_name || "PixyLabs Offer").trim();
  const eventName = String(params.event || params.event_name || "").trim();
  const payoutRaw = String(params.payout_usd !== undefined ? params.payout_usd : (params.payout !== undefined ? params.payout : "0")).trim();
  const pointsRaw = String(params.points !== undefined ? params.points : (params.currency_amount !== undefined ? params.currency_amount : "0")).trim();
  const statusRaw = String(params.status || "1").trim().toLowerCase();

  if (!userId || userId.includes("{") || userId.includes("}")) {
    return { status: 200, body: "OK - PixyLabs Postback Endpoint Active (missing or unexpanded user_id)" };
  }

  const payoutUsd = parseFloat(payoutRaw.replace(/[^0-9.\-]/g, "")) || 0;
  const rawPoints = parseFloat(pointsRaw.replace(/[^0-9.\-]/g, "")) || 0;

  const isReversal =
    statusRaw === "2" ||
    statusRaw === "rejected" ||
    statusRaw === "reversed" ||
    statusRaw === "chargeback" ||
    statusRaw === "cancelled" ||
    payoutUsd < 0 ||
    rawPoints < 0;

  // Primary: compute Coins from payout_usd ($1.00 = 600,000 Coins); fallback to points if payout_usd is 0
  let baseCoins = 0;
  if (Math.abs(payoutUsd) > 0) {
    baseCoins = Math.round(Math.abs(payoutUsd) * COINS_PER_USD);
  } else if (Math.abs(rawPoints) > 0) {
    baseCoins = Math.round(Math.abs(rawPoints));
  }

  if (baseCoins <= 0) {
    return { status: 200, body: "OK - Zero payout ignored" };
  }

  const finalCoinsDelta = isReversal ? -baseCoins : baseCoins;
  const transId = rawTxnId || `pixy_${userId}_${Date.now()}`;
  const docId = `${transId}${isReversal ? "_rev" : ""}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);

  const adminToken = await getGoogleAdminToken();

  // Idempotency check
  const existingLog = await getFirestoreDoc(adminToken, `pixylabs_logs/${docId}`);
  if (existingLog) {
    return { status: 200, body: "OK - Duplicate transaction ignored" };
  }

  const nowIso = new Date().toISOString();
  const userDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${userId}`;
  const logDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/pixylabs_logs/${docId}`;
  const notifDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/pixy_${docId}`;

  const displayOffer = eventName && !offerName.toLowerCase().includes(eventName.toLowerCase())
    ? `${offerName} (${eventName})`
    : offerName;

  const notifTitle = isReversal ? "⚠️ PixyLabs Offer Reversal" : "🎉 PixyLabs Offer Completed!";
  const notifMsg = isReversal
    ? `${displayOffer} was reversed and ${baseCoins.toLocaleString()} Coins were deducted from your wallet.`
    : `${displayOffer} credited ${baseCoins.toLocaleString()} Coins to your wallet!`;

  const writes = [
    {
      transform: {
        document: userDocPath,
        fieldTransforms: [
          { fieldPath: "coins", increment: { integerValue: String(finalCoinsDelta) } },
          { fieldPath: "totalPixylabsEarnings", increment: { integerValue: String(finalCoinsDelta) } },
          { fieldPath: "totalOfferwallEarnings", increment: { integerValue: String(finalCoinsDelta) } },
          ...(isReversal ? [] : [{ fieldPath: "completedCount", increment: { integerValue: "1" } }])
        ]
      }
    },
    {
      update: {
        name: logDocPath,
        fields: {
          userId: { stringValue: userId },
          transactionId: { stringValue: transId },
          offerId: { stringValue: offerId },
          offerName: { stringValue: displayOffer },
          payoutUsd: { doubleValue: Math.abs(payoutUsd) },
          points: { doubleValue: Math.abs(rawPoints) },
          coins: { integerValue: String(finalCoinsDelta) },
          status: { stringValue: isReversal ? "Reversed" : "Credited" },
          provider: { stringValue: "PixyLabs" },
          createdAt: { timestampValue: nowIso }
        }
      }
    },
    {
      update: {
        name: notifDocPath,
        fields: {
          userId: { stringValue: userId },
          title: { stringValue: notifTitle },
          message: { stringValue: notifMsg },
          type: { stringValue: isReversal ? "reversal" : "offerwall" },
          read: { booleanValue: false },
          createdAt: { timestampValue: nowIso }
        }
      }
    }
  ];

  const commitUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const commitRes = await fetch(commitUrl, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${adminToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ writes })
  });

  if (!commitRes.ok) {
    const errText = await commitRes.text();
    throw new Error(`Firestore commit failed (${commitRes.status}): ${errText}`);
  }

  if (!isReversal && finalCoinsDelta > 0) {
    await processReferralUnlockAndCommission(adminToken, userId, finalCoinsDelta, "PixyLabs", docId, displayOffer);
  } else if (isReversal && baseCoins > 0) {
    try {
      await traceAndHoldP2PChargeback({
        adminToken,
        projectId: FIREBASE_PROJECT_ID,
        senderId: userId,
        chargebackCoins: baseCoins,
        sourceName: "PixyLabs",
        txId: docId
      });
    } catch (cbErr) {
      console.error("[PixyLabs Chargeback Hold Error]", cbErr);
    }
  }

  console.log(`[PixyLabs Postback OK] User=${userId}, Txn=${transId}, Coins=${finalCoinsDelta}, Offer=${displayOffer}`);
  return { status: 200, body: "1" };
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

      if (!merged.user_id && !merged.uid && !merged.userId && !merged.subid) {
        return res.status(200).send("OK - TakaReward Pro PixyLabs S2S Postback Endpoint Active");
      }

      const result = await processPixylabsPostback(merged, reqOrEvent);
      return res.status(result.status).send(result.body);
    } catch (err) {
      console.error("[PixyLabs Postback Fatal]", err);
      return res.status(500).send("0");
    }
  }

  // Netlify fallback
  try {
    const queryParams = reqOrEvent.queryStringParameters || {};
    const bodyParams = reqOrEvent.body ? JSON.parse(reqOrEvent.body) : {};
    const merged = { ...queryParams, ...bodyParams };
    if (!merged.user_id && !merged.uid && !merged.userId && !merged.subid) {
      return { statusCode: 200, body: "OK - TakaReward Pro PixyLabs S2S Postback Endpoint Active" };
    }
    const result = await processPixylabsPostback(merged, reqOrEvent);
    return { statusCode: result.status, body: result.body };
  } catch (err) {
    console.error("[PixyLabs Postback Fatal]", err);
    return { statusCode: 500, body: "0" };
  }
};

module.exports = universalHandler;
module.exports.handler = universalHandler;
module.exports._verifyPixylabsRequest = verifyPixylabsRequest;
