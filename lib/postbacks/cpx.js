const { traceAndHoldP2PChargeback } = require("./_chargeback-p2p");
// Universal Serverless Auto-Postback Handler for CPX Research (cpx-research.com)
// File Location in GitHub Repo: lib/postbacks/cpx.js
// Live Main Postback URL to set in CPX Research Dashboard:
// https://www.takarewardpro.com/api/cpx-postback?status={status}&trans_id={trans_id}&user_id={user_id}&amount_local={amount_local}&amount_usd={amount_usd}&offer_id={offer_ID}&type={type}&ip_click={ip_click}&hash={secure_hash}
const crypto = require('crypto');

const FIREBASE_PROJECT_ID = "takareward-bd";
const CPX_APP_ID = "37617";

// NEVER hardcode the secret in the repository; set CPX_SECURITY_HASH in Vercel Environment Variables.
const CPX_SECURITY_HASH = (process.env.CPX_SECURITY_HASH || "").trim();

// Conversion Rate: $1.00 USD = 600,000 Coins = ৳60 BDT (10,000 Coins = ৳1 BDT)
const COINS_PER_USD = 600000;

// Official CPX Research Postback IPs (for logging & optional CPX_STRICT_IP_CHECK=true mode)
const CPX_ALLOWED_IPS = new Set([
  "157.90.97.92",
  "2a01:4f8:d0a:30ff::2"
]);

// Service Account Credentials for Superuser Admin Access to Firestore
const SERVICE_ACCOUNT = {
  client_email: process.env.FIREBASE_CLIENT_EMAIL || "",
  private_key: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  project_id: FIREBASE_PROJECT_ID
};

function cleanMacroParam(val) {
  if (Array.isArray(val)) {
    val = val.find(v => v !== undefined && v !== null && String(v).trim() !== "");
  }
  if (val === undefined || val === null) return "";
  const s = String(val).trim();
  if (!s || /^\{.*\}$/.test(s) || /^\[.*\]$/.test(s) || s === "undefined" || s === "null") return "";
  return s;
}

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

function md5Hash(str) {
  return crypto.createHash('md5').update(String(str)).digest('hex');
}

function timingSafeHexEqual(a, b) {
  const strA = String(a || "").trim().toLowerCase();
  const strB = String(b || "").trim().toLowerCase();
  if (!strA || !strB || strA.length !== strB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(strA, "utf8"), Buffer.from(strB, "utf8"));
  } catch (e) {
    return false;
  }
}

// =========================================================================
// TARGETED REFERRAL ACTIVATION (1st Task -> Active) + 10% LIFETIME COMMISSION
// + REAL-TIME DAILY & WEEKLY CHALLENGE TRACKING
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

async function processReferralUnlockAndCommission(adminToken, userId, earnedCoins, providerName, txId) {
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
      msgParts.push(`🎉 ${friendName} completed their 1st ${providerName} survey and became an Active Referral!`);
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

async function processCpxPostback(params, callerIp = "") {
  const userId = cleanMacroParam(params.user_id || params.ext_user_id || params.uid || params.userId);
  const rawTransId = cleanMacroParam(params.trans_id || params.transId || params.txid || params.transaction_id);
  const amountLocalRaw = cleanMacroParam(params.amount_local || params.currency || params.coins);
  const amountUsdRaw = cleanMacroParam(params.amount_usd || params.revenue || params.payout) || "0";
  const providedHash = cleanMacroParam(params.hash || params.secure_hash || params.sig).toLowerCase();
  const statusRaw = (cleanMacroParam(params.status) || "1").toLowerCase();
  const cpxType = (cleanMacroParam(params.type) || "complete").toLowerCase();
  const offerId = cleanMacroParam(params.offer_id || params.offer_ID || params.survey_id);
  const userIp = cleanMacroParam(params.ip_click || params.ip) || callerIp;

  if (!userId && !rawTransId && !amountLocalRaw && amountUsdRaw === "0") {
    return { status: 200, text: "1" };
  }
  if (!userId || !rawTransId) {
    return { status: 400, text: "ERROR: Missing user_id or trans_id" };
  }

  // Optional strict IP check (disabled by default so CPX Test Postback button works seamlessly)
  if (process.env.CPX_STRICT_IP_CHECK === "true" && callerIp) {
    const cleanCaller = String(callerIp).split(",")[0].trim();
    if (!CPX_ALLOWED_IPS.has(cleanCaller)) {
      console.warn(`[CPX BLOCKED 403] Untrusted IP: ${cleanCaller}`);
      return { status: 403, text: "ERROR: Untrusted IP" };
    }
  }

  // 1. Strict Mandatory MD5 Security Hash Verification: md5({trans_id}-{CPX_SECURITY_HASH})
  const activeSecret = (process.env.CPX_SECURITY_HASH || CPX_SECURITY_HASH || "").trim();
  if (!activeSecret) {
    console.error("[CPX Postback] CPX_SECURITY_HASH environment variable is not configured");
    return { status: 500, text: "ERROR: Server secret not configured" };
  }
  if (!providedHash) {
    console.warn(`[CPX Postback] Missing hash for user_id=${userId}, trans_id=${rawTransId}`);
    return { status: 403, text: "ERROR: Missing hash" };
  }
  const expectedHash = md5Hash(`${rawTransId}-${activeSecret}`).toLowerCase();
  if (!timingSafeHexEqual(providedHash, expectedHash)) {
    console.warn(`[CPX Postback] Hash mismatch for user_id=${userId}, trans_id=${rawTransId}`);
    return { status: 403, text: "ERROR: Invalid hash" };
  }

  // 2. Safe Coin Conversion ($1.00 USD = 600,000 Coins; protects against misconfigured Reward Settings)
  const payoutUsd = Math.abs(parseFloat(amountUsdRaw) || 0);
  const amountLocalNum = parseFloat(amountLocalRaw) || 0;

  let baseCoins = 0;
  if (payoutUsd > 0 && (Math.abs(amountLocalNum) === 0 || Math.abs(amountLocalNum) < payoutUsd * 10000)) {
    baseCoins = Math.round(payoutUsd * COINS_PER_USD);
  } else if (Math.abs(amountLocalNum) > 0) {
    baseCoins = Math.round(Math.abs(amountLocalNum));
  }

  // Acknowledge zero-reward screenouts gracefully with "1"
  if (baseCoins <= 0) {
    console.log(`[CPX Postback] Zero-amount ${cpxType} event acknowledged for user=${userId}, trans=${rawTransId}`);
    return { status: 200, text: "1" };
  }

  const isChargeback = (
    statusRaw === "2" ||
    statusRaw === "-1" ||
    statusRaw === "canceled" ||
    statusRaw === "reversed" ||
    amountLocalNum < 0 ||
    (parseFloat(amountUsdRaw) || 0) < 0
  );
  const finalCoinsDelta = isChargeback ? -Math.abs(baseCoins) : Math.abs(baseCoins);
  const takaAmount = parseFloat((Math.abs(baseCoins) / 10000).toFixed(2));

  const offerName = cpxType === "out"
    ? "CPX Screenout Bonus"
    : (cpxType === "bonus"
      ? "CPX Survey Bonus"
      : (offerId ? `CPX Survey #${offerId}` : "CPX Research Survey"));

  const adminToken = await getGoogleAdminToken();

  // 3. Deduplication Check (separate _rev doc preserves original credit audit log!)
  const safeTransId = rawTransId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const docId = isChargeback ? `cpx_${safeTransId}_rev` : `cpx_${safeTransId}`;
  const existingLog = await getFirestoreDoc(adminToken, `cpx_logs/${docId}`);
  if (existingLog) {
    console.log(`[CPX Postback] Duplicate ignored: ${docId}`);
    return { status: 200, text: "1" };
  }

  // 4. Atomic Commit: User Balance + P2P Offerwall Totals + Audit Log + Bengali Bell Notification
  const nowIso = new Date().toISOString();
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const userDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${userId}`;
  const logDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/cpx_logs/${docId}`;
  const notifDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/${docId}_n`;
  const publicActPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/public_activity/${docId}`;

  const userFieldTransforms = [
    { fieldPath: "coins", increment: { integerValue: String(finalCoinsDelta) } },
    { fieldPath: "totalCpxEarnings", increment: { integerValue: String(finalCoinsDelta) } },
    { fieldPath: "totalOfferwallEarnings", increment: { integerValue: String(finalCoinsDelta) } }
  ];
  if (isChargeback) {
    userFieldTransforms.push(
      { fieldPath: "chargebackCount", increment: { integerValue: "1" } },
      { fieldPath: "chargebackCoins", increment: { integerValue: String(Math.abs(baseCoins)) } }
    );
  }
  const userWrite = isChargeback
    ? {
        update: {
          name: userDocPath,
          fields: {
            chargebackRisk: { booleanValue: true },
            lastChargebackAt: { timestampValue: nowIso },
            lastChargebackSource: { stringValue: "CPX Research" },
            lastChargebackOffer: { stringValue: String(offerName || "CPX Research Survey").slice(0, 120) },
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
            transId: { stringValue: rawTransId },
            appId: { stringValue: CPX_APP_ID },
            offerId: { stringValue: offerId || `cpx_${cpxType}` },
            offerName: { stringValue: offerName },
            payoutUsd: { doubleValue: payoutUsd },
            revenue: { stringValue: String(payoutUsd) },
            amountLocalRaw: { stringValue: amountLocalRaw },
            coins: { integerValue: String(finalCoinsDelta) },
            currencyAmount: { integerValue: String(finalCoinsDelta) },
            taka: { doubleValue: takaAmount },
            status: { stringValue: isChargeback ? "reversed" : "credited" },
            type: { stringValue: isChargeback ? "2" : "1" },
            cpxType: { stringValue: cpxType },
            userIp: { stringValue: String(userIp || "") },
            provider: { stringValue: "CPX Research" },
            createdAt: { timestampValue: nowIso }
          }
        }
      },
      {
        update: {
          name: notifDocPath,
          fields: {
            userId: { stringValue: userId },
            title: { stringValue: isChargeback ? "⚠️ CPX Survey Reversal" : "🎉 CPX Research Survey Completed!" },
            message: {
              stringValue: isChargeback
                ? `${offerName} was reversed and ${Math.abs(baseCoins).toLocaleString()} Coins were adjusted.`
                : `Congratulations! You completed ${offerName} and earned +${Math.abs(baseCoins).toLocaleString()} Coins!`
            },
            type: { stringValue: "offerwall" },
            read: { booleanValue: false },
            time: { stringValue: "Just now" },
            createdAt: { timestampValue: nowIso }
          }
        }
      }
    ]
  };

  if (!isChargeback && finalCoinsDelta > 0) {
    const userDocForAct = await getFirestoreDoc(adminToken, `users/${encodeURIComponent(userId)}`).catch(() => null);
    const rawUserName = (userDocForAct && userDocForAct.fields && userDocForAct.fields.name && userDocForAct.fields.name.stringValue) ? userDocForAct.fields.name.stringValue.trim() : "Member";
    const firstWord = rawUserName.split(/\s+/)[0].replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, "").slice(0, 7) || "Member";
    const maskedUser = firstWord.length > 3 ? (firstWord.slice(0, 4) + "***") : (firstWord + "***");
    const rawUPhoto = (userDocForAct && userDocForAct.fields && userDocForAct.fields.photoURL && userDocForAct.fields.photoURL.stringValue) ? userDocForAct.fields.photoURL.stringValue.trim() : "";
    const safeUPhoto = (rawUPhoto && (/^(\.?\/assets\/avatars\/|https:\/\/|data:image\/)/i.test(rawUPhoto)) && rawUPhoto.length <= 120000) ? rawUPhoto : "";
    const presetMatch = safeUPhoto.match(/avatar-([1-8])\.webp/i);
    const avatarIdx = presetMatch ? parseInt(presetMatch[1], 10) : ((Math.abs(String(userId).split("").reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0)) % 8) + 1);
    commitPayload.writes.push({
      update: {
        name: publicActPath,
        fields: {
          type: { stringValue: "earn" },
          userName: { stringValue: maskedUser },
          source: { stringValue: "CPX Research" },
          offerName: { stringValue: String(offerName || "CPX Research Survey").slice(0, 80) },
          amountTaka: { doubleValue: Number((finalCoinsDelta / 10000).toFixed(2)) },
          coins: { integerValue: String(finalCoinsDelta) },
          avatarIdx: { integerValue: String(avatarIdx) },
          photoURL: { stringValue: safeUPhoto || `/assets/avatars/avatar-${avatarIdx}.webp` },
          createdAt: { timestampValue: nowIso }
        }
      }
    });
  }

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
    console.error("[CPX Postback Commit Error]", errText);
    return { status: 500, text: "ERROR: Database commit failed" };
  }

  if (!isChargeback && finalCoinsDelta > 0) {
    await processReferralUnlockAndCommission(adminToken, userId, finalCoinsDelta, "CPX Research", docId);
  } else if (isChargeback) {
    await traceAndHoldP2PChargeback({ adminToken, projectId: FIREBASE_PROJECT_ID, senderId: userId, chargebackCoins: Math.abs(baseCoins), sourceName: "CPX Research", offerName, logDocId: docId });
  }

  console.log(`[CPX Postback OK] User=${userId}, Trans=${rawTransId}, Coins=${finalCoinsDelta}, Type=${cpxType}`);
  // CPX Research expects HTTP 200 with body "1"
  return { status: 200, text: "1" };
}

const universalHandler = async (reqOrEvent, res) => {
  if (res && typeof res.status === "function") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Content-Type", "text/plain");

    if (reqOrEvent.method === "OPTIONS") {
      return res.status(200).send("1");
    }

    try {
      const callerIp = (reqOrEvent.headers && (reqOrEvent.headers["x-forwarded-for"] || reqOrEvent.headers["x-real-ip"])) || "";
      const queryParams = reqOrEvent.query || {};
      const bodyParams = (reqOrEvent.body && typeof reqOrEvent.body === "object") ? reqOrEvent.body : {};
      const merged = { ...queryParams, ...bodyParams };

      const result = await processCpxPostback(merged, callerIp);
      return res.status(result.status).send(result.text);
    } catch (err) {
      console.error("[CPX Postback Fatal]", err);
      return res.status(500).send("ERROR: " + (err.message || "Internal error"));
    }
  }

  try {
    const callerIp = (reqOrEvent.headers && (reqOrEvent.headers["x-forwarded-for"] || reqOrEvent.headers["client-ip"])) || "";
    const queryParams = reqOrEvent.queryStringParameters || {};
    const bodyParams = reqOrEvent.body ? JSON.parse(reqOrEvent.body) : {};
    const merged = { ...queryParams, ...bodyParams };

    const result = await processCpxPostback(merged, callerIp);
    return { statusCode: result.status, headers: { "Content-Type": "text/plain" }, body: result.text };
  } catch (err) {
    return { statusCode: 500, body: "ERROR: " + err.message };
  }
};

module.exports = universalHandler;
module.exports.handler = universalHandler;
module.exports._processCpxPostback = processCpxPostback;
