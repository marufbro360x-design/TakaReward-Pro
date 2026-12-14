// Universal Serverless Function for Takareward Pro P2P Balance Transfer System
// File Location in GitHub Repo: api/p2p-transfer.js
// Live Endpoint: https://www.takarewardpro.com/api/p2p-transfer
const crypto = require('crypto');

const FIREBASE_PROJECT_ID = "takareward-bd";

// Service Account Credentials for Superuser Admin Access to Firestore
const SERVICE_ACCOUNT = {
  client_email: process.env.FIREBASE_CLIENT_EMAIL || "",
  private_key: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  project_id: FIREBASE_PROJECT_ID
};

// Generates Google OAuth2 Access Token using pure Node built-in crypto
async function getGoogleAdminToken() {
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

// Fetch a single document from Firestore REST API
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

// Query Firestore collection using structured query
async function queryFirestore(token, structuredQuery) {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ structuredQuery })
  });
  if (!res.ok) {
    throw new Error(`Firestore query failed with status ${res.status}`);
  }
  const results = await res.json();
  return (Array.isArray(results) ? results : [])
    .filter(r => r.document)
    .map(r => ({
      id: r.document.name.split("/").pop(),
      data: parseFirestoreFields(r.document.fields || {})
    }));
}

// Helper to convert Firestore typed fields to normal JS object
function parseFirestoreFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v.stringValue !== undefined) out[k] = v.stringValue;
    else if (v.integerValue !== undefined) out[k] = parseInt(v.integerValue, 10);
    else if (v.doubleValue !== undefined) out[k] = parseFloat(v.doubleValue);
    else if (v.booleanValue !== undefined) out[k] = v.booleanValue;
    else if (v.timestampValue !== undefined) out[k] = v.timestampValue;
    else if (v.mapValue !== undefined) out[k] = parseFirestoreFields(v.mapValue.fields || {});
    else if (v.arrayValue !== undefined) {
      out[k] = (v.arrayValue.values || []).map(val => {
        if (val.stringValue !== undefined) return val.stringValue;
        if (val.integerValue !== undefined) return parseInt(val.integerValue, 10);
        return val;
      });
    } else out[k] = null;
  }
  return out;
}


// Verify Firebase ID Token (RS256 against Google public X509 certificates)
let cachedGoogleCertsP2P = null;
let cachedCertsExpiryP2P = 0;

async function getGooglePublicCertsP2P() {
  const now = Date.now();
  if (cachedGoogleCertsP2P && now < cachedCertsExpiryP2P) return cachedGoogleCertsP2P;
  const res = await fetch("https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com");
  if (!res.ok) throw new Error("Failed to fetch Google public certificates");
  const cc = res.headers.get("cache-control") || "";
  const m = cc.match(/max-age=(\d+)/i);
  const maxAge = m ? parseInt(m[1], 10) : 3600;
  cachedGoogleCertsP2P = await res.json();
  cachedCertsExpiryP2P = now + Math.max(300, maxAge - 60) * 1000;
  return cachedGoogleCertsP2P;
}

async function verifyFirebaseIdTokenP2P(idToken) {
  if (!idToken || typeof idToken !== "string") {
    const e = new Error("Authentication required. Please sign in again.");
    e.statusCode = 401;
    throw e;
  }
  const parts = idToken.split(".");
  if (parts.length !== 3) {
    const e = new Error("Malformed authentication token");
    e.statusCode = 401;
    throw e;
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  if (header.alg !== "RS256" || !header.kid) {
    const e = new Error("Invalid token algorithm");
    e.statusCode = 401;
    throw e;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    const e = new Error("Invalid token audience or issuer");
    e.statusCode = 401;
    throw e;
  }
  if (!payload.sub || typeof payload.sub !== "string" || payload.exp <= nowSec) {
    const e = new Error("Authentication token expired. Please refresh.");
    e.statusCode = 401;
    throw e;
  }
  const certs = await getGooglePublicCertsP2P();
  const cert = certs[header.kid];
  if (!cert) {
    const e = new Error("Unknown token signing key");
    e.statusCode = 401;
    throw e;
  }
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(cert, Buffer.from(sigB64, "base64url"))) {
    const e = new Error("Invalid authentication token signature");
    e.statusCode = 401;
    throw e;
  }
  return { uid: payload.sub, email: String(payload.email || "").toLowerCase() };
}

// Hash Security PIN with SHA-256
function hashPin(pin) {
  return crypto.createHash('sha256').update(String(pin).trim()).digest('hex');
}

// Core P2P Transfer Processor
async function processTransfer(body) {
  const senderId = String(body.senderId || "").trim();
  const receiverInput = String(body.receiverInput || body.receiver || "").trim();
  const rawAmountTaka = parseFloat(body.amountTaka || body.amount || 0);
  const rawPin = String(body.securityPin || body.pin || "").trim();
  const idempotencyKey = String(body.txid || body.idempotencyKey || `TX-P2P-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`).trim();

  if (!senderId) {
    return { status: 400, data: { success: false, error: "Sender ID is required" } };
  }
  if (!receiverInput) {
    return { status: 400, data: { success: false, error: "Receiver username or ID is required" } };
  }
  if (isNaN(rawAmountTaka) || rawAmountTaka <= 0) {
    return { status: 400, data: { success: false, error: "Invalid transfer amount" } };
  }
  if (!rawPin || rawPin.length < 4) {
    return { status: 400, data: { success: false, error: "4-Digit Security PIN is required" } };
  }

  const adminToken = await getGoogleAdminToken();

  // 1. Idempotency Check: reject duplicate request
  const existingTx = await getFirestoreDoc(adminToken, `balance_transfers/${encodeURIComponent(idempotencyKey)}`);
  if (existingTx) {
    return {
      status: 200,
      data: {
        success: true,
        alreadyProcessed: true,
        txid: idempotencyKey,
        message: "Transaction already processed"
      }
    };
  }

  // 2. Fetch System Settings from transfer_settings/config
  const settingsDoc = await getFirestoreDoc(adminToken, "transfer_settings/config");
  const settings = settingsDoc ? parseFirestoreFields(settingsDoc.fields || {}) : {};
  if (settings.enabled === false) {
    return { status: 403, data: { success: false, error: "P2P Balance Transfer system is temporarily disabled by admin." } };
  }

  const minTransferTaka = (settings.minTransferTaka !== undefined && settings.minTransferTaka !== null && !isNaN(Number(settings.minTransferTaka))) ? Number(settings.minTransferTaka) : 20;
  const maxTransferTaka = (settings.maxTransferTaka !== undefined && settings.maxTransferTaka !== null && !isNaN(Number(settings.maxTransferTaka))) ? Number(settings.maxTransferTaka) : 5000;
  const feePercent = (settings.feePercent !== undefined && settings.feePercent !== null && !isNaN(Number(settings.feePercent))) ? Math.max(0, Number(settings.feePercent)) : 2.0;

  if (rawAmountTaka < minTransferTaka) {
    return { status: 400, data: { success: false, error: `Minimum transfer amount is ৳${minTransferTaka}` } };
  }
  if (rawAmountTaka > maxTransferTaka) {
    return { status: 400, data: { success: false, error: `Maximum transfer amount is ৳${maxTransferTaka}` } };
  }

  // 3. Fetch Sender
  const senderDoc = await getFirestoreDoc(adminToken, `users/${senderId}`);
  if (!senderDoc) {
    return { status: 404, data: { success: false, error: "Sender account not found" } };
  }
  const senderData = parseFirestoreFields(senderDoc.fields || {});
  if (senderData.isBlocked || senderData.isSuspended) {
    return { status: 403, data: { success: false, error: "Sender account is suspended from making transfers." } };
  }
  if ((parseInt(senderData.coins, 10) || 0) < 0 || senderData.chargebackRisk || senderData.chargebackHold) {
    return {
      status: 403,
      data: {
        success: false,
        error: "⚠️ চার্জব্যাক/রিভার্সাল সিকিউরিটি রিভিউয়ের কারণে আপনার P2P ট্রান্সফার সাময়িকভাবে হোল্ড করা হয়েছে। অনুগ্রহ করে অ্যাডমিন সাপোর্টে যোগাযোগ করুন।"
      }
    };
  }

  // Security PIN Verification (Audit Fix #2: reads from server-only user_secrets/{senderId} with brute-force lock)
  const secretDoc = await getFirestoreDoc(adminToken, `user_secrets/${senderId}`);
  const secretData = secretDoc ? parseFirestoreFields(secretDoc.fields || {}) : {};
  const nowMs = Date.now();
  const pinLockedUntil = Number(secretData.pinLockedUntil || 0);
  if (pinLockedUntil > nowMs) {
    const minsLeft = Math.max(1, Math.ceil((pinLockedUntil - nowMs) / 60000));
    return { status: 429, data: { success: false, error: `অনেকবার ভুল পিন দেওয়ায় নিরাপত্তা লক চালু হয়েছে। ${minsLeft} মিনিট পর আবার চেষ্টা করুন।` } };
  }

  const storedPinHash = secretData.securityPinHash || senderData.securityPinHash || "";
  const providedPinHash = hashPin(rawPin);
  if (!storedPinHash) {
    return { status: 400, data: { success: false, error: "Security PIN is not set yet. Please set your 4-digit PIN first." } };
  }

  if (storedPinHash !== providedPinHash) {
    const nextFailed = (Number(secretData.failedPinAttempts) || 0) + 1;
    const nextLockUntil = nextFailed >= 5 ? (nowMs + 15 * 60 * 1000) : 0;
    try {
      await fetch(`https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${adminToken}` },
        body: JSON.stringify({
          writes: [{
            update: {
              name: `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/user_secrets/${senderId}`,
              fields: {
                securityPinHash: { stringValue: storedPinHash },
                failedPinAttempts: { integerValue: String(nextFailed) },
                pinLockedUntil: { integerValue: String(nextLockUntil) },
                updatedAt: { timestampValue: new Date().toISOString() }
              }
            }
          }]
        })
      });
    } catch (e) {}
    return { status: 401, data: { success: false, error: "Incorrect Security PIN. Please try again." } };
  }

  // Reset failed attempts & auto-migrate legacy PIN into user_secrets/{senderId}
  if (!secretData.securityPinHash || Number(secretData.failedPinAttempts || 0) > 0) {
    try {
      await fetch(`https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${adminToken}` },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/user_secrets/${senderId}`,
                fields: {
                  securityPinHash: { stringValue: storedPinHash },
                  failedPinAttempts: { integerValue: "0" },
                  pinLockedUntil: { integerValue: "0" },
                  updatedAt: { timestampValue: new Date().toISOString() }
                }
              }
            },
            {
              update: {
                name: `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${senderId}`,
                fields: { hasSecurityPin: { booleanValue: true } }
              },
              updateMask: { fieldPaths: ["hasSecurityPin"] }
            }
          ]
        })
      });
    } catch (e) {}
  }

  // 4. Fetch Receiver
  let receiverData = null;
  let receiverId = null;

  // Direct UID match?
  const directReceiverDoc = await getFirestoreDoc(adminToken, `users/${receiverInput}`);
  if (directReceiverDoc) {
    receiverId = receiverInput;
    receiverData = parseFirestoreFields(directReceiverDoc.fields || {});
  } else {
    // Match by invite code or email
    const cleanInvite = receiverInput.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    const queryInvite = {
      from: [{ collectionId: "users" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "myInviteCode" },
          op: "EQUAL",
          value: { stringValue: cleanInvite }
        }
      },
      limit: 1
    };
    const inviteResults = await queryFirestore(adminToken, queryInvite);
    if (inviteResults.length > 0) {
      receiverId = inviteResults[0].id;
      receiverData = inviteResults[0].data;
    } else {
      // Try email
      const queryEmail = {
        from: [{ collectionId: "users" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "email" },
            op: "EQUAL",
            value: { stringValue: receiverInput.toLowerCase() }
          }
        },
        limit: 1
      };
      const emailResults = await queryFirestore(adminToken, queryEmail);
      if (emailResults.length > 0) {
        receiverId = emailResults[0].id;
        receiverData = emailResults[0].data;
      }
    }
  }

  if (!receiverData || !receiverId) {
    return { status: 404, data: { success: false, error: "Receiver not found. Check User ID or Referral Code." } };
  }

  // Prevent self-transfer
  if (receiverId === senderId) {
    return { status: 400, data: { success: false, error: "Self-transfer is not permitted. You cannot transfer balance to yourself." } };
  }
  if (receiverData.isBlocked || receiverData.isSuspended) {
    return { status: 403, data: { success: false, error: "Receiver account cannot receive transfers at this time." } };
  }

  // 5. Source-Aware Transferable Balance Calculation (Hard Rules)
  // Eligible Transferable Sources: Task Earnings, Browsing Earnings, Offerwall Earnings (timewall, offerwall.gg, upwall)
  // Non-Transferable: Signup Bonus (30,000), Referral Rewards (10,000 / 100,000), Received Transfers
  // Note: Single-field filter avoids requiring a manual composite index in Firestore!
  const userTasksQuery = {
    from: [{ collectionId: "submissions" }],
    where: {
      fieldFilter: { field: { fieldPath: "userId" }, op: "EQUAL", value: { stringValue: senderId } }
    }
  };
  const userTasks = await queryFirestore(adminToken, userTasksQuery);
  let taskEarnedCoins = 0;
  userTasks.forEach(t => {
    if (t.data.status === "Approved") {
      taskEarnedCoins += (parseInt(t.data.rewardCoins, 10) || (parseFloat(t.data.rewardTaka || 0) * 10000));
    }
  });

  const surfEarnedCoins = parseInt(senderData.totalSurfEarnings, 10) || 0;
  const offerwallEarningsCoins = (parseInt(senderData.totalTimeWallEarnings, 10) || 0) +
                                 (parseInt(senderData.totalOfferwallEarnings, 10) || 0) +
                                 (parseInt(senderData.totalUpwallEarnings, 10) || 0);

  const totalEligibleEarnedCoins = taskEarnedCoins + surfEarnedCoins + offerwallEarningsCoins;

  // Subtract Prior Sent Transfers (Principal + Fees)
  const priorTransfersQuery = {
    from: [{ collectionId: "balance_transfers" }],
    where: {
      fieldFilter: { field: { fieldPath: "senderId" }, op: "EQUAL", value: { stringValue: senderId } }
    }
  };
  const priorTransfers = await queryFirestore(adminToken, priorTransfersQuery);
  let priorDeductedCoins = 0;
  priorTransfers.forEach(tx => {
    if (tx.data.status === "Success") {
      priorDeductedCoins += (parseInt(tx.data.totalDeductionCoins, 10) || 0);
    }
  });

  // Calculate strict transferable balance
  let availableTransferableCoins = Math.max(0, totalEligibleEarnedCoins - priorDeductedCoins);

  // Fallback safety cap: cannot exceed sender's unlocked Main Balance (coins - heldCoins)
  const currentSenderCoins = parseInt(senderData.coins, 10) || 0;
  const senderHeldCoins = Math.max(0, parseInt(senderData.heldCoins, 10) || 0);
  const unlockedSenderCoins = Math.max(0, currentSenderCoins - senderHeldCoins);
  availableTransferableCoins = Math.min(availableTransferableCoins, unlockedSenderCoins);

  // Non-transferable deduction floor = (Signup bonus 30,000 if referredBy present) + (Referrals * 10,000) + (Received P2P)
  const signupBonusCoins = senderData.referredBy ? 30000 : 0;
  const nonTransferableFloor = signupBonusCoins +
                               (parseInt(senderData.totalP2PReceived, 10) || 0) +
                               (parseInt(senderData.referralCount, 10) || 0) * 10000;
  const maxSafeTransferableByFloor = Math.max(0, currentSenderCoins - nonTransferableFloor);
  availableTransferableCoins = Math.min(availableTransferableCoins, maxSafeTransferableByFloor);

  // 6. Fee Calculation & Deductions
  const amountCoins = Math.round(rawAmountTaka * 10000);
  const calculatedFeeTaka = (rawAmountTaka * feePercent) / 100;
  const feeTaka = parseFloat(calculatedFeeTaka.toFixed(2));
  const feeCoins = Math.round(feeTaka * 10000);
  const totalDeductionCoins = amountCoins + feeCoins;
  const totalDeductionTaka = parseFloat((rawAmountTaka + feeTaka).toFixed(2));

  if (totalDeductionCoins > availableTransferableCoins) {
    const availTaka = (availableTransferableCoins / 10000).toFixed(2);
    const heldNote = senderHeldCoins > 0 ? ` (৳${(senderHeldCoins / 10000).toFixed(2)} is currently on P2P Chargeback Partial Hold)` : "";
    return {
      status: 400,
      data: {
        success: false,
        error: `Insufficient transferable balance! You have ৳${availTaka} transferable${heldNote}. Total required with fee: ৳${totalDeductionTaka}.`
      }
    };
  }

  // 7. Atomic Commit via Firestore REST API (Reversal Protection)
  const nowIso = new Date().toISOString();
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const senderDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${senderId}`;
  const receiverDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${receiverId}`;
  const transferDocPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/balance_transfers/${encodeURIComponent(idempotencyKey)}`;
  const senderLedgerPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/wallet_transactions/${encodeURIComponent(idempotencyKey)}_debit`;
  const receiverLedgerPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/wallet_transactions/${encodeURIComponent(idempotencyKey)}_credit`;
  const senderNotifPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/${encodeURIComponent(idempotencyKey)}_s`;
  const receiverNotifPath = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/${encodeURIComponent(idempotencyKey)}_r`;

  const commitPayload = {
    writes: [
      // 1. Debit Sender
      {
        transform: {
          document: senderDocPath,
          fieldTransforms: [
            {
              fieldPath: "coins",
              increment: { integerValue: String(-totalDeductionCoins) }
            },
            {
              fieldPath: "totalP2PSent",
              increment: { integerValue: String(totalDeductionCoins) }
            }
          ]
        }
      },
      // 2. Credit Receiver (Tagged with totalP2PReceived to lock re-transfer)
      {
        transform: {
          document: receiverDocPath,
          fieldTransforms: [
            {
              fieldPath: "coins",
              increment: { integerValue: String(amountCoins) }
            },
            {
              fieldPath: "totalP2PReceived",
              increment: { integerValue: String(amountCoins) }
            }
          ]
        }
      },
      // 3. Write Transfer Ledger Record
      {
        update: {
          name: transferDocPath,
          fields: {
            txid: { stringValue: idempotencyKey },
            senderId: { stringValue: senderId },
            senderName: { stringValue: senderData.name || "Sender" },
            senderEmail: { stringValue: senderData.email || "" },
            receiverId: { stringValue: receiverId },
            receiverName: { stringValue: receiverData.name || "Receiver" },
            receiverEmail: { stringValue: receiverData.email || "" },
            amountTaka: { doubleValue: rawAmountTaka },
            amountCoins: { integerValue: String(amountCoins) },
            feeTaka: { doubleValue: feeTaka },
            feeCoins: { integerValue: String(feeCoins) },
            totalDeductionCoins: { integerValue: String(totalDeductionCoins) },
            totalDeductionTaka: { doubleValue: totalDeductionTaka },
            status: { stringValue: "Success" },
            sourceType: { stringValue: "p2p_transfer" },
            receiverTransferable: { booleanValue: false }, // Received funds are NOT transferable
            createdAt: { timestampValue: nowIso }
          }
        }
      },
      // 4a. Sender Wallet Transaction Ledger Entry (Debit)
      {
        update: {
          name: senderLedgerPath,
          fields: {
            txid: { stringValue: idempotencyKey },
            userId: { stringValue: senderId },
            type: { stringValue: "debit" },
            source_type: { stringValue: "p2p_sent" },
            amountTaka: { doubleValue: totalDeductionTaka },
            amountCoins: { integerValue: String(totalDeductionCoins) },
            feeTaka: { doubleValue: feeTaka },
            feeCoins: { integerValue: String(feeCoins) },
            withdrawable: { booleanValue: false },
            transferable: { booleanValue: false },
            status: { stringValue: "Success" },
            referenceUserId: { stringValue: receiverId },
            createdAt: { timestampValue: nowIso }
          }
        }
      },
      // 4b. Receiver Wallet Transaction Ledger Entry (Credit - Withdraw YES, Transfer NO)
      {
        update: {
          name: receiverLedgerPath,
          fields: {
            txid: { stringValue: idempotencyKey },
            userId: { stringValue: receiverId },
            type: { stringValue: "credit" },
            source_type: { stringValue: "received_transfer" },
            amountTaka: { doubleValue: rawAmountTaka },
            amountCoins: { integerValue: String(amountCoins) },
            remaining_amount: { integerValue: String(amountCoins) },
            withdrawable: { booleanValue: true },
            transferable: { booleanValue: false },
            status: { stringValue: "Success" },
            referenceUserId: { stringValue: senderId },
            createdAt: { timestampValue: nowIso }
          }
        }
      },
      // 4. Sender Notification
      {
        update: {
          name: senderNotifPath,
          fields: {
            userId: { stringValue: senderId },
            title: { stringValue: "💸 P2P ট্রান্সফার সফল!" },
            message: { stringValue: `৳${rawAmountTaka} has been successfully transferred to @${receiverData.name || "User"}. Fee: ৳${feeTaka}. (TxID: ${idempotencyKey})` },
            time: { stringValue: "Just now" },
            createdAt: { timestampValue: nowIso }
          }
        }
      },
      // 5. Receiver Notification
      {
        update: {
          name: receiverNotifPath,
          fields: {
            userId: { stringValue: receiverId },
            title: { stringValue: "💰 P2P ব্যালেন্স গ্রহণ!" },
            message: { stringValue: `You have received ৳${rawAmountTaka} from @${senderData.name || "User"}. (TxID: ${idempotencyKey})` },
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

  const commitData = await commitRes.json();
  if (!commitRes.ok || commitData.error) {
    console.error("[P2P Transfer Commit Failed - Rollback Enforced]", JSON.stringify(commitData));
    return {
      status: 500,
      data: {
        success: false,
        error: "Transfer processing failed. Automatic reversal enforced: no balance was deducted."
      }
    };
  }

  console.log(`[P2P Transfer Committed Successfully] Tx: ${idempotencyKey}, From: ${senderId} -> To: ${receiverId}, Amount: ৳${rawAmountTaka}, Fee: ৳${feeTaka}`);

  return {
    status: 200,
    data: {
      success: true,
      txid: idempotencyKey,
      senderName: senderData.name || "User",
      receiverName: receiverData.name || "User",
      receiverId: receiverId,
      amountTaka: rawAmountTaka,
      amountCoins: amountCoins,
      feeTaka: feeTaka,
      feeCoins: feeCoins,
      totalDeductionTaka: totalDeductionTaka,
      totalDeductionCoins: totalDeductionCoins,
      message: `৳${rawAmountTaka} has been successfully transferred to @${receiverData.name || "User"}.`
    }
  };
}

// Universal Handler Export (Works on both Vercel and Netlify)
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
const universalHandler = async (reqOrEvent, res) => {
  if (res && typeof res.status === "function") {
    res.setHeader("Access-Control-Allow-Origin", getAllowedCorsOrigin(reqOrEvent));
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Content-Type", "application/json");

    if (reqOrEvent.method === "OPTIONS") {
      return res.status(200).json({ success: true });
    }

    // Health check
    if (reqOrEvent.method === "GET") {
      return res.status(200).json({ success: true, service: "Takareward Pro P2P Transfer API", status: "Active" });
    }

    try {
      const authHeader = (reqOrEvent.headers && (reqOrEvent.headers.authorization || reqOrEvent.headers.Authorization)) || "";
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      const decodedAuth = await verifyFirebaseIdTokenP2P(idToken);
      const body = reqOrEvent.body && typeof reqOrEvent.body === "object" ? reqOrEvent.body : JSON.parse(reqOrEvent.body || "{}");
      // Always enforce authenticated Firebase UID as senderId (blocks senderId spoofing)
      body.senderId = decodedAuth.uid;
      const result = await processTransfer(body);
      return res.status(result.status).json(result.data);
    } catch (err) {
      console.error("[P2P API Error]", err);
      const st = err && err.statusCode ? err.statusCode : 500;
      return res.status(st).json({ success: false, error: err.message || "Internal server error" });
    }
  }

  // Netlify fallback
  const corsHeaders = {
    "Access-Control-Allow-Origin": getAllowedCorsOrigin(reqOrEvent),
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Content-Type": "application/json"
  };

  if (reqOrEvent.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers: corsHeaders, body: JSON.stringify({ success: true }) };
  }

  try {
    const authHeader = (reqOrEvent.headers && (reqOrEvent.headers.authorization || reqOrEvent.headers.Authorization)) || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const decodedAuth = await verifyFirebaseIdTokenP2P(idToken);
    const body = reqOrEvent.body ? JSON.parse(reqOrEvent.body) : {};
    body.senderId = decodedAuth.uid;
    const result = await processTransfer(body);
    return { statusCode: result.status, headers: corsHeaders, body: JSON.stringify(result.data) };
  } catch (err) {
    const st = err && err.statusCode ? err.statusCode : 500;
    return { statusCode: st, headers: corsHeaders, body: JSON.stringify({ success: false, error: err.message }) };
  }
};

module.exports = universalHandler;
module.exports.handler = universalHandler;
