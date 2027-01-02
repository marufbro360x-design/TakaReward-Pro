"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/Toast";
import { callWalletAction } from "@/lib/walletApi";
import { OFFERWALL_KEYS } from "@/lib/offerwalls";
import { Info, X, Clock, ArrowUpRight, CheckCircle2, Globe } from "lucide-react";

function BrandIcon({ title = "", url = "" }) {
  const s = `${title} ${url}`.toLowerCase();
  if (s.includes("facebook") || s.includes("fb.com")) {
    return (
      <span className="w-6 h-6 rounded-full bg-[#1877F2]/10 text-[#1877F2] inline-flex items-center justify-center shrink-0">
        <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
          <path d="M13.5 22v-8.2h2.8l.4-3.2h-3.2V8.6c0-.9.3-1.6 1.6-1.6h1.7V4.1c-.3 0-1.3-.1-2.5-.1-2.5 0-4.1 1.5-4.1 4.2v2.4H7.5v3.2h2.7V22h3.3z" />
        </svg>
      </span>
    );
  }
  if (s.includes("telegram") || s.includes("t.me")) {
    return (
      <span className="w-6 h-6 rounded-full bg-[#229ED9]/10 text-[#229ED9] inline-flex items-center justify-center shrink-0">
        <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
          <path d="M21.2 4.3L2.8 11.4c-1.2.5-1.2 1.2-.2 1.5l4.7 1.5 10.9-6.9c.5-.3 1-.1.6.2L10 15.6l-.3 4.8c.5 0 .7-.2 1-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.4-1.5z" />
        </svg>
      </span>
    );
  }
  if (s.includes("youtube") || s.includes("youtu.be")) {
    return (
      <span className="w-6 h-6 rounded-full bg-[#FF0000]/10 text-[#FF0000] inline-flex items-center justify-center shrink-0">
        <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
          <path d="M23.5 6.2a3 3 0 00-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 00.5 6.2 31.4 31.4 0 000 12a31.4 31.4 0 00.5 5.8 3 3 0 002.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 002.1-2.1A31.4 31.4 0 0024 12a31.4 31.4 0 00-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z" />
        </svg>
      </span>
    );
  }
  return (
    <span className="w-6 h-6 rounded-full bg-orange-50 dark:bg-orange-950/50 text-[#f97316] inline-flex items-center justify-center shrink-0">
      <Globe className="w-3.5 h-3.5" />
    </span>
  );
}

export default function BrowsingPage() {
  const { user, formatCoins } = useAuth();
  const { showToast } = useToast();
  const [showNotice, setShowNotice] = useState(true);
  const [unviewedOnly, setUnviewedOnly] = useState(false);
  const [customTasks, setCustomTasks] = useState([]);
  const [completedMap, setCompletedMap] = useState({});
  const [activeTimer, setActiveTimer] = useState(null); // { task, remaining, claiming }
  const intervalRef = useRef(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("tr_browsing_done_today") || "{}");
      const today = new Date().toISOString().slice(0, 10);
      if (saved.date === today && saved.map) setCompletedMap(saved.map);
    } catch {}
  }, []);

  useEffect(() => {
    let active = true;
    getDocs(collection(db, "tasks"))
      .then((snap) => {
        if (!active) return;
        const list = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data() || {};
          if (d.taskType === "browsing" && d.active !== false) {
            list.push({
              id: docSnap.id,
              title: d.title || "Sponsored Web Visit",
              durationSeconds: Number(d.durationSeconds || 15),
              rewardCoins: Number(d.rewardCoins || 500),
              clickUrl: d.url || d.clickUrl || OFFERWALL_KEYS.MONETAG_DIRECT_AD_LINK,
            });
          }
        });
        setCustomTasks(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  const allAds = useMemo(() => {
    const uid = encodeURIComponent(user?.uid || "guest");
    const owUrl = `https://offerwall.gg/wall/${OFFERWALL_KEYS.OFFERWALL_GG_PUBLIC_KEY}?userId=${uid}`;
    const defaults = [
      { id: "ow_br_1", title: "Offerwall.GG Traffic & Browsing Task #1 — Visit Partner Site", durationSeconds: 15, rewardCoins: 500, clickUrl: owUrl },
      { id: "mt_br_1", title: "Sponsored Direct Link Browsing Task #1 — Visit & Engage", durationSeconds: 15, rewardCoins: 500, clickUrl: OFFERWALL_KEYS.MONETAG_DIRECT_AD_LINK },
      { id: "mt_br_2", title: "Sponsored Direct Link Browsing Task #2 — Instant 500 Coins", durationSeconds: 15, rewardCoins: 500, clickUrl: OFFERWALL_KEYS.MONETAG_DIRECT_AD_LINK },
      { id: "mt_br_3", title: "Sponsored Direct Link Browsing Task #3 — Quick Web Visit", durationSeconds: 15, rewardCoins: 500, clickUrl: OFFERWALL_KEYS.MONETAG_DIRECT_AD_LINK },
      { id: "ow_br_2", title: "Offerwall.GG Sponsored Web Visit — Frameless Browsing", durationSeconds: 15, rewardCoins: 500, clickUrl: owUrl },
    ];
    return [...customTasks, ...defaults];
  }, [customTasks, user?.uid]);

  const visibleAds = useMemo(
    () => (unviewedOnly ? allAds.filter((a) => !completedMap[a.id]) : allAds),
    [allAds, unviewedOnly, completedMap]
  );

  const totalCoins = useMemo(
    () => visibleAds.reduce((sum, a) => sum + (Number(a.rewardCoins) || 0), 0),
    [visibleAds]
  );

  const startAd = (task) => {
    if (completedMap[task.id]) {
      showToast("You already viewed this ad today.");
      return;
    }
    if (activeTimer) {
      showToast("Please finish the current browsing timer first.");
      return;
    }
    window.open(task.clickUrl, "_blank", "noopener,noreferrer");
    const secs = Math.max(5, Number(task.durationSeconds) || 15);
    setActiveTimer({ task, remaining: secs, claiming: false });

    let left = secs;
    intervalRef.current = setInterval(async () => {
      left -= 1;
      if (left > 0) {
        setActiveTimer((prev) => (prev ? { ...prev, remaining: left } : null));
      } else {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
        setActiveTimer((prev) => (prev ? { ...prev, remaining: 0, claiming: true } : null));
        try {
          const res = await callWalletAction({
            action: "browsing_claim",
            taskId: task.id,
            taskTitle: task.title,
          });
          const credited = res.coinsAdded || task.rewardCoins;
          const nextMap = { ...completedMap, [task.id]: Date.now() };
          setCompletedMap(nextMap);
          try {
            localStorage.setItem(
              "tr_browsing_done_today",
              JSON.stringify({ date: new Date().toISOString().slice(0, 10), map: nextMap })
            );
          } catch {}
          showToast(`Credited ${formatCoins(credited)}!`);
        } catch (err) {
          showToast(err.message || "Could not verify browsing claim.");
        } finally {
          setActiveTimer(null);
        }
      }
    }, 1000);
  };

  return (
    <div className="space-y-4">
      {showNotice && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl px-4 py-3 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
            <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <p>
              Any link served through advertisements is not an endorsement or recommendation by TakaReward Pro. Please
              exercise your due diligence before use.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNotice(false)}
            className="text-slate-400 hover:text-slate-600 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Active Countdown Bar */}
      {activeTimer && (
        <div className="bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-900 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Clock className="w-4 h-4 text-[#f97316] animate-spin shrink-0" />
            <p className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
              {activeTimer.claiming
                ? "Verifying & crediting reward..."
                : `Keep the sponsored page open — ${activeTimer.remaining}s remaining`}
            </p>
          </div>
          <span className="text-xs font-extrabold text-[#f97316] shrink-0">
            +{formatCoins(activeTimer.task.rewardCoins)}
          </span>
        </div>
      )}

      {/* Stats & Toggle Row */}
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold">
          {visibleAds.length} Ads
        </span>
        <span className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold">
          {formatCoins(totalCoins)}
        </span>
        <label className="inline-flex items-center gap-2 cursor-pointer ml-1 select-none">
          <button
            type="button"
            role="switch"
            aria-checked={unviewedOnly}
            onClick={() => setUnviewedOnly((v) => !v)}
            className={`w-9 h-5 rounded-full transition relative ${
              unviewedOnly ? "bg-[#f97316]" : "bg-slate-300 dark:bg-slate-700"
            }`}
          >
            <span
              className={`block w-4 h-4 rounded-full bg-white shadow absolute top-0.5 transition-all ${
                unviewedOnly ? "left-[18px]" : "left-0.5"
              }`}
            />
          </button>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Unviewed only</span>
        </label>
      </div>

      {/* RewardJoy Flat Ad Cards */}
      <div className="space-y-2.5">
        {visibleAds.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-400">
            All browsing ads viewed for today! Check back tomorrow.
          </div>
        ) : (
          visibleAds.map((ad) => {
            const done = !!completedMap[ad.id];
            return (
              <button
                key={ad.id}
                type="button"
                onClick={() => startAd(ad)}
                className={`w-full text-left bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-orange-300 dark:hover:border-orange-700 rounded-xl px-4 py-3.5 transition flex items-center justify-between gap-3 ${
                  done ? "opacity-60" : "hover:shadow-sm"
                }`}
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <BrandIcon title={ad.title} url={ad.clickUrl} />
                    <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                      {ad.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-xs pl-8">
                    <span className="font-extrabold text-[#f97316]">{formatCoins(ad.rewardCoins)}</span>
                    <span className="inline-flex items-center gap-1 text-slate-400 font-medium">
                      <Clock className="w-3.5 h-3.5" /> {ad.durationSeconds}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-400 font-medium">
                      <ArrowUpRight className="w-3.5 h-3.5" /> Frameless
                    </span>
                  </div>
                </div>
                {done ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                ) : (
                  <span className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                    !
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
