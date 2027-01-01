const { traceAndHoldP2PChargeback } = require("./_chargeback-p2p");
// Universal Serverless Auto-Postback Handler for Gaintwall (gaintwall.com)
// File Location in GitHub Repo: api/gaintwall-postback.js
// Live Postback URL to set in Gaintwall Edit Placement:
// https://www.takarewardpro.com/api/gaintwall-postback?userId={user_id}&offerId={offer_id}&offerName={offer_name}&payout={payout}&reward={reward}&transactionId={transaction_id}&status={status}&hash={hash}

const crypto = require('crypto');

const FIREBASE_PROJECT_ID = "takareward-bd";
const GAINTWALL_OFFERWALL_KEY = (process.env.GAINTWALL_OFFERWALL_KEY || "VaWkdoWdrn57UEbbm0Fdt2oCAJYXUbRn").trim();
const GAINTWALL_API_KEY = (process.env.GAINTWALL_API_PLACEMENT_KEY || process.env.GAINTWALL_API_KEY || "").trim();
// Support BOTH Offerwall placement secret and API placement secret simultaneously via Vercel Env Vars
const GAINTWALL_POSTBACK_SECRET = (process.env.GAINTWALL_POSTBACK_SECRET || "").trim();
const GAINTWALL_API_POSTBACK_SECRET = (process.env.GAINTWALL_API_POSTBACK_SECRET || "").trim();
const GAINTWALL_API_SECRET = (process.env.GAINTWALL_API_SECRET || "").trim();
const GAINTWALL_API_PLACEMENT_SECRET = (process.env.GAINTWALL_API_PLACEMENT_SECRET || "").trim();

// Conversion Rate:
// TakaReward Pro Standard: $1.00 USD = 600,000 Coins = ৳60 BDT (10,000 Coins = ৳1 BDT)
// Gaintwall Placement Exchange Rate: $1.00 USD = 6,000 Gaintwall Coins (so 1 Gaintwall Coin = 100 TakaReward Coins)
const COINS_PER_USD = 600000;
const GAINTWALL_REWARD_MULTIPLIER = 100;

// Service Account Credentials for Superuser Admin Access to Firestore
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

function sha256Hash(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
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

    // 1. Update User's Real-Time Daily Challenge Earnings (BD UTC+6, resets automatically on new day)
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

    // Read referrer's current weekly challenge fields for clean weekly rollover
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
    } else {
      console.log(`[${providerName} Referral+Challenge OK] Referrer=${referrerUid}, FirstUnlock=${isFirstActivation}, Commission=${commissionCoins}, WeekTeamCoins=${nextWeeklyTeamCoins}`);
    }
  } catch (err) {
    console.warn(`[${providerName} Referral Error]`, err && err.message ? err.message : err);
  }
}

async function processGaintwallPostback(params) {
  // Gaintwall Official Macros:
  // userId={user_id}&offerId={offer_id}&offerName={offer_name}&payout={payout}&reward={reward}&transactionId={transaction_id}&status={status}&ip={ip}&country={country}&sub1={aff_sub}&sub2={aff_sub2}&hash={hash}
  const userId = String(params.userId || params.user_id || params.uid || params.subId || params.sub1 || "").trim();
  const rawOfferIdForHash = String(
    params.offerId !== undefined ? params.offerId : (params.offer_id !== undefined ? params.offer_id : "")
  ).trim();
  const rawOfferId = rawOfferIdForHash || "gaintwall_offer";
  const offerName = String(params.offerName || params.offer_name || "Gaintwall Offer").trim();
  const rawTransId = String(params.transactionId || params.transaction_id || params.transId || params.txid || "").trim();
  const payoutRaw = String(
    params.payout !== undefined ? params.payout : (params.payout_usd !== undefined ? params.payout_usd : (params.yout !== undefined ? params.yout : "0"))
  ).trim();
  const rewardRaw = String(
    params.reward !== undefined ? params.reward : (params.amount !== undefined ? params.amount : (params.points !== undefined ? params.points : "0"))
  ).trim();
  const statusRaw = String(params.status || "approved").trim().toLowerCase();
  const userIp = String(params.ip || params.userIp || "").trim();
  const country = String(params.country || "").trim();
  const providedHash = String(params.hash || params.signature || params.sig || "").trim().toLowerCase();

  if (!userId) {
    return { status: 400, text: "ERROR: Missing userId" };
  }

  const transId = rawTransId || `gw_${userId}_${Date.now()}`;

  // 1. Mandatory SHA256 Hash Verification: SHA256(user_id + offer_id + transaction_id + secret)
  // Validates against both the Offerwall placement secret and the API Integration placement secret
  const configuredSecrets = Array.from(new Set([
    GAINTWALL_POSTBACK_SECRET,
    GAINTWALL_API_POSTBACK_SECRET,
    GAINTWALL_API_SECRET,
    GAINTWALL_API_PLACEMENT_SECRET
  ].filter(Boolean)));
  if (configuredSecrets.length === 0) {
    throw new Error("Missing GAINTWALL_POSTBACK_SECRET or GAINTWALL_API_POSTBACK_SECRET in Environment Variables");
  }
  if (!providedHash || providedHash.startsWith("{") || providedHash.startsWith("[")) {
    console.warn(`[Gaintwall Postback] Missing hash for userId=${userId}, transId=${rawTransId}`);
    return { status: 403, text: "Invalid hash signature" };
  }
  const validHashes = [];
  for (const secret of configuredSecrets) {
    validHashes.push(
      sha256Hash(`${userId}${rawOfferIdForHash}${rawTransId}${secret}`).toLowerCase(),
      sha256Hash(`${userId}${rawOfferId}${rawTransId}${secret}`).toLowerCase()
    );
  }
  if (!validHashes.includes(providedHash)) {
    console.warn(`[Gaintwall Postback] Hash mismatch for userId=${userId}, transId=${rawTransId}`);
    return { status: 403, text: "Invalid hash signature" };
  }

  // 2. Calculate TakaReward Pro Coins ($1.00 USD = 600,000 Coins = ৳60 BDT)
  // On Gaintwall placement, exchange rate is 6000 per $1 USD (so 1 Gaintwall Coin = 100 TakaReward Coins).
  // For example, $0.04 USD = 240 Gaintwall Coins = 24,000 TakaReward Coins = ৳2.40 BDT!
  const payoutUsd = parseFloat(payoutRaw) || 0;
  const rewardNum = parseFloat(rewardRaw) || 0;

  const coinsFromPayout = Math.abs(payoutUsd) > 0
    ? Math.round(Math.abs(payoutUsd) * COINS_PER_USD)
    : 0;

  let coinsFromReward = 0;
  if (Math.abs(rewardNum) > 0) {
    if (Math.abs(rewardNum) < 1) {
      // If reward was sent as raw USD decimal (e.g. 0.04)
      coinsFromReward = Math.round(Math.abs(rewardNum) * COINS_PER_USD);
    } else if (Math.abs(rewardNum) < 50000) {
      // Gaintwall 6000-rate reward (e.g. 240 for $0.04) -> multiply by 100 -> 24,000 Coins (৳2.40 BDT)
      coinsFromReward = Math.round(Math.abs(rewardNum) * GAINTWALL_REWARD_MULTIPLIER);
    } else {
      coinsFromReward = Math.round(Math.abs(rewardNum));
    }
  }

  let baseCoins = Math.max(coinsFromPayout, coinsFromReward);

  if (baseCoins <= 0) {
    baseCoins = 6000; // Minimum fallback (৳0.60) for test postbacks
  }

  const isReversed = statusRaw === "rejected" || statusRaw === "reversed" || statusRaw === "chargeback" || statusRaw === "2" || payoutUsd < 0 || rewardNum < 0;
  const finalCoinsDelta = isReversed ? -Math.abs(baseCoins) : Math.abs(baseCoins);
  const takaAmount = parseFloat((Math.abs(baseCoins) / 10000).toFixed(2));

  const adminToken = await getGoogleAdminToken();

  // 3. Deduplication Check
  const docId = `gw_${transId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const existingLog = await getFirestoreDoc(adminToken, `gaintwall_logs/${docId}`);
  if (existingLog) {
    const existingStatus = existingLog.fields?.status?.stringValue || "credited";
    if (!isReversed || existingStatus === "reversed") {
      return { status: 200, text: "OK" };
    }
  }

  // 4. Commit Credit/Debit to User & Write Log + Notification
  const nowIso = new Date().toISOString();
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const userDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${userId}`;
  const logDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/gaintwall_logs/${docId}`;
  const notifDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/${docId}_n`;

  const userFieldTransforms = [
    { fieldPath: "coins", increment: { integerValue: String(finalCoinsDelta) } },
    { fieldPath: "totalGaintwallEarnings", increment: { integerValue: String(finalCoinsDelta) } },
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
            lastChargebackSource: { stringValue: "Gaintwall" },
            lastChargebackOffer: { stringValue: String(offerName || "Gaintwall Offer").slice(0, 120) },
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
            offerId: { stringValue: rawOfferId },
            offerName: { stringValue: offerName },
            payoutUsd: { doubleValue: Math.abs(payoutUsd) },
            rewardRaw: { stringValue: rewardRaw },
            coins: { integerValue: String(finalCoinsDelta) },
            currencyAmount: { integerValue: String(finalCoinsDelta) },
            taka: { doubleValue: takaAmount },
            status: { stringValue: isReversed ? "reversed" : "credited" },
            type: { stringValue: isReversed ? "2" : "1" },
            userIp: { stringValue: userIp },
            country: { stringValue: country },
            provider: { stringValue: "Gaintwall" },
            createdAt: { timestampValue: nowIso }
          }
        }
      },
      {
        update: {
          name: notifDocPath,
          fields: {
            userId: { stringValue: userId },
            title: { stringValue: isReversed ? "⚠️ Gaintwall Offer Reversal" : "🎉 Gaintwall Offer Completed!" },
            message: {
              stringValue: isReversed
                ? `Gaintwall offer (${offerName}) was reversed and ${Math.abs(baseCoins).toLocaleString()} Coins were adjusted.`
                : `Congratulations! You completed the Gaintwall offer (${offerName}) and earned +${Math.abs(baseCoins).toLocaleString()} Coins!`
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
    console.error("[Gaintwall Postback Commit Error]", errText);
    return { status: 500, text: "ERROR: Database commit failed" };
  }

  if (!isReversed && finalCoinsDelta > 0) {
    await processReferralUnlockAndCommission(adminToken, userId, finalCoinsDelta, "Gaintwall", docId, offerName);
  } else if (isReversed) {
    await traceAndHoldP2PChargeback({ adminToken, projectId: FIREBASE_PROJECT_ID, senderId: userId, chargebackCoins: Math.abs(baseCoins), sourceName: "Gaintwall", offerName, logDocId: docId });
  }

  console.log(`[Gaintwall Postback OK] User=${userId}, Trans=${transId}, Coins=${finalCoinsDelta}, Offer=${offerName}`);
  return { status: 200, text: "OK" };
}

const universalHandler = async (reqOrEvent, res) => {
  // Vercel / Express style
  if (res && typeof res.status === "function") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

    if (reqOrEvent.method === "OPTIONS") {
      return res.status(200).send("OK");
    }

    try {
      const queryParams = reqOrEvent.query || {};
      const bodyParams = (reqOrEvent.body && typeof reqOrEvent.body === "object") ? reqOrEvent.body : {};
      const merged = { ...queryParams, ...bodyParams };

      if (!merged.userId && !merged.user_id && !merged.uid && !merged.subId && !merged.sub1) {
        return res.status(200).send("OK - TakaReward Pro Gaintwall S2S Postback Endpoint Active");
      }

      const result = await processGaintwallPostback(merged);
      return res.status(result.status).send(result.text);
    } catch (err) {
      console.error("[Gaintwall Postback Fatal]", err);
      return res.status(500).send("ERROR: " + (err.message || "Internal error"));
    }
  }

  // Netlify Function fallback
  try {
    const queryParams = reqOrEvent.queryStringParameters || {};
    const bodyParams = reqOrEvent.body ? JSON.parse(reqOrEvent.body) : {};
    const merged = { ...queryParams, ...bodyParams };

    if (!merged.userId && !merged.user_id && !merged.uid && !merged.subId && !merged.sub1) {
      return { statusCode: 200, body: "OK - TakaReward Pro Gaintwall S2S Postback Endpoint Active" };
    }

    const result = await processGaintwallPostback(merged);
    return { statusCode: result.status, body: result.text };
  } catch (err) {
    return { statusCode: 500, body: "ERROR: " + err.message };
  }
};

module.exports = universalHandler;
module.exports.handler = universalHandler;
