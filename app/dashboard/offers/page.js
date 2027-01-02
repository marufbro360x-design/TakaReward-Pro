"use client";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/Toast";
import { OFFERWALL_PARTNERS } from "@/lib/offerwalls";
import {
  ExternalLink,
  Search,
  Sparkles,
  X,
  Smartphone,
  Monitor,
  Layers,
  CheckCircle2,
  ArrowUpRight,
} from "lucide-react";

function saveStartedOffer(item) {
  try {
    const key = "tr_started_offers";
    const list = JSON.parse(localStorage.getItem(key) || "[]");
    const id = String(item.id || item.offerId || item.title);
    const filtered = list.filter((x) => String(x.id) !== id);
    filtered.unshift({
      id,
      title: item.title || item.name || "Offer",
      provider: item.provider || item.network || "Offerwall",
      image: item.image || item.icon || "",
      coins: Number(item.coins || item.rewardCoins || 0),
      clickUrl: item.clickUrl || item.url || "",
      startedAt: Date.now(),
    });
    localStorage.setItem(key, JSON.stringify(filtered.slice(0, 60)));
  } catch {}
}

export default function OffersPage() {
  const { user, countryCode, formatCoins } = useAuth();
  const { showToast } = useToast();
  const [games, setGames] = useState([]);
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [device, setDevice] = useState("all");
  const [selectedOffer, setSelectedOffer] = useState(null);
  const [activeWall, setActiveWall] = useState(null);

  useEffect(() => {
    if (!user?.uid) return;
    let active = true;
    setLoading(true);
    fetch(`/api/offers?userId=${encodeURIComponent(user.uid)}&country=${encodeURIComponent(countryCode || "BD")}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setGames(Array.isArray(data.games) ? data.games : []);
        setOffers(Array.isArray(data.offers) ? data.offers : []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.uid, countryCode]);

  const filterList = (list) => {
    const q = search.trim().toLowerCase();
    return list.filter((item) => {
      const title = String(item.title || item.name || "").toLowerCase();
      const provider = String(item.provider || item.network || "").toLowerCase();
      const dev = String(item.device || item.devices || "all").toLowerCase();
      if (q && !title.includes(q) && !provider.includes(q)) return false;
      if (device !== "all" && !dev.includes(device) && dev !== "all") return false;
      return true;
    });
  };

  const filteredGames = useMemo(() => filterList(games).slice(0, 18), [games, search, device]);
  const filteredOffers = useMemo(() => filterList(offers).slice(0, 18), [offers, search, device]);

  const openPartnerWall = (partner) => {
    if (!user?.uid) return;
    const url = partner.buildUrl(user.uid, user);
    setActiveWall({ ...partner, url });
  };

  const renderGrid = (items, title, badgeText) => (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-base sm:text-lg font-extrabold tracking-tight">{title}</h2>
          <span className="px-2 py-0.5 rounded-full bg-orange-50 dark:bg-orange-950/50 text-[#f97316] text-[11px] font-bold">
            {items.length} {badgeText || "Active"}
          </span>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 rounded-2xl p-2.5 animate-pulse space-y-2.5"
            >
              <div className="aspect-square rounded-xl bg-slate-100 dark:bg-slate-800" />
              <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded w-3/4" />
              <div className="h-3.5 bg-orange-100 dark:bg-orange-950/40 rounded w-1/2" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-7 text-center text-xs text-slate-400">
          No live API items for this filter right now — try our 10 Offerwall Partners below.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-3">
          {items.map((item, idx) => (
            <button
              key={item.id || idx}
              type="button"
              onClick={() => setSelectedOffer(item)}
              className="text-left group bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-orange-300 dark:hover:border-orange-700 rounded-2xl p-2.5 flex flex-col gap-2 transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <div className="relative aspect-square rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800">
                {item.image || item.icon ? (
                  <img
                    src={item.image || item.icon}
                    alt={item.title || "Offer"}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    loading="lazy"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-400 text-xs font-bold">
                    OFFER
                  </div>
                )}
                <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-slate-900/75 text-white text-[9px] font-bold backdrop-blur-sm">
                  {item.provider || item.network || "Live"}
                </span>
              </div>
              <div className="min-w-0 flex-1 flex flex-col justify-between gap-1">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
                  {item.title || item.name}
                </p>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs font-extrabold text-[#f97316]">
                    {formatCoins(item.coins || item.rewardCoins || 0)}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#f97316]" />
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-7">
      {/* Top Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search games, apps or offerwalls..."
            className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm outline-none focus:border-[#f97316] transition"
          />
        </div>
        <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1 rounded-xl w-fit">
          {[
            { id: "all", label: "All", icon: Layers },
            { id: "android", label: "Android", icon: Smartphone },
            { id: "ios", label: "iOS", icon: Smartphone },
            { id: "desktop", label: "PC", icon: Monitor },
          ].map((d) => {
            const Icon = d.icon;
            const active = device === d.id;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => setDevice(d.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                  active
                    ? "bg-[#f97316] text-white shadow-sm"
                    : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {d.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live API Games & Offers */}
      {renderGrid(filteredGames, "Featured Games", "Live")}
      {renderGrid(filteredOffers, "Apps & Quick Offers", "Live")}

      {/* Offerwall Partners Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#f97316]" />
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight">Offerwall Partners</h2>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold">
              {OFFERWALL_PARTNERS.length} Walls
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
          {OFFERWALL_PARTNERS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => openPartnerWall(p)}
              className="group text-left bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-orange-300 dark:hover:border-orange-700 rounded-2xl p-4 flex flex-col justify-between gap-3 transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <div className="flex items-start justify-between gap-2">
                <div
                  className={`w-10 h-10 rounded-xl bg-gradient-to-br ${p.accent} text-white font-black text-sm flex items-center justify-center shadow-sm`}
                >
                  {p.name.slice(0, 2).toUpperCase()}
                </div>
                <span className="px-2 py-0.5 rounded-full bg-orange-50 dark:bg-orange-950/50 text-[#f97316] text-[10px] font-bold">
                  {p.badge}
                </span>
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white group-hover:text-[#f97316] transition">
                  {p.name}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                  {p.description}
                </p>
              </div>
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-400 group-hover:text-[#f97316] pt-1 border-t border-slate-100 dark:border-slate-800">
                <span>{p.tag}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Offer Details Modal */}
      {selectedOffer && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedOffer(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {selectedOffer.image || selectedOffer.icon ? (
                  <img
                    src={selectedOffer.image || selectedOffer.icon}
                    alt={selectedOffer.title}
                    className="w-14 h-14 rounded-xl object-cover shrink-0 border border-slate-200 dark:border-slate-800"
                  />
                ) : null}
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#f97316]">
                    {selectedOffer.provider || selectedOffer.network || "Offerwall"}
                  </span>
                  <h3 className="text-base font-extrabold leading-snug line-clamp-2">
                    {selectedOffer.title || selectedOffer.name}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOffer(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-xl bg-orange-50/80 dark:bg-orange-950/30 border border-orange-200/70 dark:border-orange-900/50">
              <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Total Reward</span>
              <span className="text-lg font-black text-[#f97316]">
                {formatCoins(selectedOffer.coins || selectedOffer.rewardCoins || 0)}
              </span>
            </div>

            <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
              <p className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Requirements
              </p>
              <p className="leading-relaxed">
                {selectedOffer.description ||
                  selectedOffer.requirements ||
                  "Install and complete the offer requirements as a new user. Do not use a VPN or proxy."}
              </p>
            </div>

            <a
              href={selectedOffer.clickUrl || selectedOffer.url || "#"}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                saveStartedOffer(selectedOffer);
                showToast("Offer started! Track it in My Offers.");
                setSelectedOffer(null);
              }}
              className="w-full py-3 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              Start Offer <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        </div>
      )}

      {/* Partner Offerwall Iframe Modal */}
      {activeWall && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
          onClick={() => setActiveWall(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-8 h-8 rounded-lg bg-gradient-to-br ${activeWall.accent} text-white font-black text-xs flex items-center justify-center`}
                >
                  {activeWall.name.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3 className="text-sm font-extrabold leading-tight">{activeWall.name}</h3>
                  <p className="text-[11px] text-slate-400">Instant postback tracking active</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={activeWall.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1"
                >
                  Open Tab <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setActiveWall(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <iframe
              src={activeWall.url}
              title={activeWall.name}
              className="flex-1 w-full bg-white"
              allow="clipboard-write"
            />
          </div>
        </div>
      )}
    </div>
  );
}
