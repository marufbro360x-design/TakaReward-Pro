"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, query, where, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/AuthProvider";
import { Sparkles, CheckCircle2, Clock, ExternalLink } from "lucide-react";

export default function MyOffersPage() {
  const { user, formatCoins } = useAuth();
  const [tab, setTab] = useState("started");
  const [started, setStarted] = useState([]);
  const [completed, setCompleted] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("tr_started_offers") || "[]");
      setStarted(Array.isArray(saved) ? saved : []);
    } catch {
      setStarted([]);
    }
  }, []);

  useEffect(() => {
    if (!user?.uid) return;
    let active = true;
    setLoading(true);
    // Safe query without limit+orderBy mismatch
    getDocs(query(collection(db, "notifications"), where("userId", "==", user.uid)))
      .then((snap) => {
        if (!active) return;
        const rows = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data() || {};
          const coins = Number(d.coins || d.amount || 0);
          const type = String(d.type || "").toLowerCase();
          if (coins > 0 && (type.includes("offer") || type.includes("postback") || type.includes("credit") || d.title)) {
            const ts = d.createdAt?.toMillis ? d.createdAt.toMillis() : Number(d.timestamp || 0);
            rows.push({
              id: docSnap.id,
              title: d.title || d.message || "Offer Completed",
              provider: d.provider || d.network || "Offerwall",
              coins,
              ts,
            });
          }
        });
        rows.sort((a, b) => b.ts - a.ts);
        setCompleted(rows.slice(0, 50));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.uid]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#f97316]" /> My Offers
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track offers you started and verify credited completions.
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setTab("started")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
              tab === "started" ? "bg-[#f97316] text-white" : "text-slate-500"
            }`}
          >
            <Clock className="w-3.5 h-3.5" /> In Progress ({started.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("completed")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
              tab === "completed" ? "bg-[#f97316] text-white" : "text-slate-500"
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Completed ({completed.length})
          </button>
        </div>
      </div>

      {tab === "started" ? (
        started.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">No offers started yet</p>
            <p className="text-xs text-slate-400">
              Start any game or app offer from the Offers tab and it will appear here.
            </p>
            <Link
              href="/dashboard/offers"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#f97316] text-white text-xs font-bold"
            >
              Browse Offers
            </Link>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {started.map((item) => (
              <div
                key={item.id}
                className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.image ? (
                    <img src={item.image} alt={item.title} className="w-11 h-11 rounded-xl object-cover shrink-0" />
                  ) : (
                    <div className="w-11 h-11 rounded-xl bg-orange-50 dark:bg-orange-950/50 text-[#f97316] font-bold text-xs flex items-center justify-center shrink-0">
                      GO
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate">{item.title}</p>
                    <p className="text-[11px] text-slate-400">{item.provider}</p>
                    <p className="text-xs font-extrabold text-[#f97316] mt-0.5">{formatCoins(item.coins)}</p>
                  </div>
                </div>
                {item.clickUrl && (
                  <a
                    href={item.clickUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-[#f97316]"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
            ))}
          </div>
        )
      ) : loading ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-400">
          Loading completed offers...
        </div>
      ) : completed.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-400">
          No credited offers yet. Completed offers credit automatically via instant postback.
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {completed.map((row) => (
            <div key={row.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold truncate">{row.title}</p>
                <p className="text-[11px] text-slate-400">
                  {row.provider} {row.ts ? `• ${new Date(row.ts).toLocaleDateString()}` : ""}
                </p>
              </div>
              <span className="text-xs sm:text-sm font-extrabold text-emerald-600 dark:text-emerald-400 shrink-0">
                +{formatCoins(row.coins)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
