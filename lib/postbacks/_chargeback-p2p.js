// Shared P2P Smart Partial Chargeback Hold helper
// Used by all 8 offerwall postback handlers when a reversal/chargeback leaves the original user with a negative balance.
// Zero extra Firestore reads on normal (non-chargeback) postbacks.

const MAX_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

function parseFieldInt(fields, key, def = 0) {
  const f = fields && fields[key];
  if (!f) return def;
  if (f.integerValue !== undefined) return parseInt(f.integerValue, 10) || def;
  if (f.doubleValue !== undefined) return Math.round(Number(f.doubleValue)) || def;
  if (f.stringValue !== undefined) return parseInt(f.stringValue, 10) || def;
  return def;
}

function parseFieldStr(fields, key, def = "") {
  const f = fields && fields[key];
  if (!f) return def;
  if (f.stringValue !== undefined) return String(f.stringValue);
  return def;
}

function parseFieldTimeMs(fields, key) {
  const f = fields && fields[key];
  if (!f) return 0;
  if (f.timestampValue) {
    const t = Date.parse(f.timestampValue);
    return Number.isFinite(t) ? t : 0;
  }
  if (f.integerValue !== undefined) return parseInt(f.integerValue, 10) || 0;
  return 0;
}

async function getDocRest(adminToken, projectId, path) {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${path}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) return null;
  return await res.json();
}

async function queryRecentSentP2P(adminToken, projectId, senderId) {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:runQuery`;
  // Single-field filter (no composite index required in Firestore)
  const body = {
    structuredQuery: {
      from: [{ collectionId: "balance_transfers" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "senderId" },
          op: "EQUAL",
          value: { stringValue: String(senderId) }
        }
      },
      limit: 30
    }
  };
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${adminToken}`
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) return [];
  const rows = await res.json();
  if (!Array.isArray(rows)) return [];
  const now = Date.now();
  const list = [];
  for (const r of rows) {
    if (!r.document || !r.document.fields) continue;
    const f = r.document.fields;
    const status = parseFieldStr(f, "status", "");
    if (status && status !== "Success") continue;
    const receiverId = parseFieldStr(f, "receiverId", "");
    if (!receiverId || receiverId === String(senderId)) continue;
    const createdMs = parseFieldTimeMs(f, "createdAt");
    if (createdMs > 0 && (now - createdMs) > MAX_LOOKBACK_MS) continue;
    const amountCoins = parseFieldInt(f, "amountCoins", 0) ||
      Math.round((Number(f.amountTaka?.doubleValue || f.amountTaka?.integerValue || 0) || 0) * 10000);
    if (amountCoins <= 0) continue;
    list.push({
      id: r.document.name.split("/").pop(),
      receiverId,
      amountCoins,
      createdMs
    });
  }
  // Sort newest transfer first
  list.sort((a, b) => b.createdMs - a.createdMs);
  return list;
}

/**
 * Traces recent P2P transfers when a chargeback pushes the original user's balance negative.
 * Locks ONLY the uncovered deficit (partial hold) on the P2P receiver(s) via `heldCoins`
 * and sends a clear Bengali notification explaining the partial hold.
 */
async function traceAndHoldP2PChargeback({
  adminToken,
  projectId,
  senderId,
  chargebackCoins,
  sourceName,
  offerName,
  logDocId
}) {
  try {
    const absCbCoins = Math.abs(Math.round(Number(chargebackCoins) || 0));
    if (!adminToken || !projectId || !senderId || absCbCoins <= 0) return;

    // 1. Check original user's balance AFTER the chargeback deduction
    const senderDoc = await getDocRest(adminToken, projectId, `users/${encodeURIComponent(senderId)}`);
    if (!senderDoc || !senderDoc.fields) return;

    const senderCoinsAfter = parseFieldInt(senderDoc.fields, "coins", 0);
    // If sender had enough coins to cover the chargeback themselves, do NOT touch any P2P receiver!
    if (senderCoinsAfter >= 0) return;

    // Only cover the uncovered negative deficit (capped at this chargeback's amount)
    let remainingDeficit = Math.min(absCbCoins, Math.abs(senderCoinsAfter));
    if (remainingDeficit <= 0) return;

    const senderName = parseFieldStr(senderDoc.fields, "name", "User").slice(0, 50) || "User";
    const recentTransfers = await queryRecentSentP2P(adminToken, projectId, senderId);
    if (!recentTransfers.length) return;

    // Aggregate per receiver up to remainingDeficit
    const holdByReceiver = new Map();
    for (const tx of recentTransfers) {
      if (remainingDeficit <= 0) break;
      const alloc = Math.min(remainingDeficit, tx.amountCoins);
      if (alloc <= 0) continue;
      holdByReceiver.set(tx.receiverId, (holdByReceiver.get(tx.receiverId) || 0) + alloc);
      remainingDeficit -= alloc;
    }

    if (holdByReceiver.size === 0) return;

    const nowIso = new Date().toISOString();
    const safeLog = String(logDocId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
    const cleanSource = String(sourceName || "Offerwall").slice(0, 40);
    const cleanOffer = String(offerName || `${cleanSource} Offer`).slice(0, 100);
    const writes = [];

    for (const [receiverId, holdCoins] of holdByReceiver.entries()) {
      const holdTaka = (holdCoins / 10000).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
      const receiverDocPath = `projects/${projectId}/databases/(default)/documents/users/${receiverId}`;
      const notifDocPath = `projects/${projectId}/databases/(default)/documents/notifications/cbp2p_${safeLog}_${receiverId.slice(0, 8)}`;

      writes.push({
        update: {
          name: receiverDocPath,
          fields: {
            linkedChargebackRisk: { booleanValue: true },
            lastLinkedChargebackAt: { timestampValue: nowIso },
            lastLinkedChargebackFrom: { stringValue: String(senderId) },
            lastLinkedChargebackFromName: { stringValue: senderName },
            lastLinkedChargebackSource: { stringValue: cleanSource },
            lastLinkedChargebackOffer: { stringValue: cleanOffer },
            lastLinkedChargebackCoins: { integerValue: String(holdCoins) }
          }
        },
        updateMask: {
          fieldPaths: [
            "linkedChargebackRisk",
            "lastLinkedChargebackAt",
            "lastLinkedChargebackFrom",
            "lastLinkedChargebackFromName",
            "lastLinkedChargebackSource",
            "lastLinkedChargebackOffer",
            "lastLinkedChargebackCoins"
          ]
        },
        updateTransforms: [
          { fieldPath: "heldCoins", increment: { integerValue: String(holdCoins) } },
          { fieldPath: "linkedChargebackCount", increment: { integerValue: "1" } }
        ]
      });

      writes.push({
        update: {
          name: notifDocPath,
          fields: {
            userId: { stringValue: String(receiverId) },
            title: { stringValue: "⚠️ P2P চার্জব্যাক পার্শিয়াল হোল্ড" },
            message: {
              stringValue: `আপনি ${senderName} থেকে P2P ট্রান্সফার পেয়েছিলেন। ওই ইউজারের অ্যাকাউন্টে ${cleanSource} (${cleanOffer}) থেকে চার্জব্যাক আসায় এবং তার ব্যালেন্সে পর্যাপ্ত কয়েন না থাকায় ঘাটতির সমান ৳${holdTaka} (${holdCoins.toLocaleString()} কয়েন) সাময়িকভাবে হোল্ড (লক) করা হয়েছে। আপনার নিজের বাকি ব্যালেন্স সম্পূর্ণ নিরাপদ আছে এবং আপনি তা স্বাভাবিকভাবে ব্যবহার বা ক্যাশআউট করতে পারবেন।`
            },
            type: { stringValue: "chargeback_hold" },
            read: { booleanValue: false },
            time: { stringValue: "Just now" },
            createdAt: { timestampValue: nowIso }
          }
        }
      });
    }

    const commitUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:commit`;
    const commitRes = await fetch(commitUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({ writes })
    });

    if (!commitRes.ok) {
      const errTxt = await commitRes.text();
      console.error("[P2P Chargeback Partial Hold Error]", errTxt);
    } else {
      console.log(`[P2P Chargeback Partial Hold OK] Sender=${senderId}, Receivers=${holdByReceiver.size}, Source=${cleanSource}`);
    }
  } catch (err) {
    console.error("[P2P Chargeback Trace Fatal]", err);
  }
}

module.exports = { traceAndHoldP2PChargeback };
