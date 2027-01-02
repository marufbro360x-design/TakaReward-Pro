"use client";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/Toast";
import { callWalletAction } from "@/lib/walletApi";
import { Copy, Link2, Users, ChevronLeft, ChevronRight, Percent, Gift } from "lucide-react";

const PAGE_SIZE = 10;

export default function ReferralsPage() {
  const { user, userData, formatCoins } = useAuth();
  const { showToast } = useToast();
  const [referrals, setReferrals] = useState([]);
  const [last30Days, setLast30Days] = useState([]);
  const [last30Total, setLast30Total] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [refInput, setRefInput] = useState("");
  const [applying, setApplying] = useState(false);

  const referralCode = userData?.referralCode || (user?.uid ? user.uid.slice(0, 8).toUpperCase() : "");
  const referralLink =
    typeof window !== "undefined" && referralCode
      ? `${window.location.origin}/?ref=${referralCode}`
      : `https://www.takarewardpro.com/?ref=${referralCode}`;

  useEffect(() => {
    if (!user?.uid) return;
    let active = true;
    setLoading(true);
    callWalletAction({ action: "get_my_referrals" })
      .then((res) => {
        if (!active) return;
        setReferrals(Array.isArray(res.referrals) ? res.referrals : []);
        setLast30Days(Array.isArray(res.last30Days) ? res.last30Days : []);
        setLast30Total(Number(res.last30DaysTotalCoins || 0));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const copyText = async (text, msg) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(msg);
    } catch {
      showToast("Copy failed — please copy manually.");
    }
  };

  const applyCode = async (e) => {
    e.preventDefault();
    if (!refInput.trim() || applying) return;
    setApplying(true);
    try {
      await callWalletAction({ action: "apply_referral", code: refInput.trim().toUpperCase() });
      showToast("Referral code applied!");
      setRefInput("");
    } catch (err) {
      showToast(err.message || "Invalid referral code.");
    } finally {
      setApplying(false);
    }
  };

  const activeCount = useMemo(() => referrals.filter((r) => r.referralActivated).length, [referrals]);
  const totalPages = Math.max(1, Math.ceil(referrals.length / PAGE_SIZE));
  const pagedReferrals = referrals.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const maxDayCoins = useMemo(
    () => Math.max(1, ...last30Days.map((d) => Number(d.coins || 0))),
    [last30Days]
  );

  return (
    <div className="space-y-4">
      {/* Card 1: Your referral link */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base font-extrabold">Your referral link</h1>
          <span className="px-2.5 py-0.5 rounded-full bg-orange-50 dark:bg-orange-950/50 text-[#f97316] text-xs font-bold">
            Code: {referralCode || "—"}
          </span>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-mono text-slate-700 dark:text-slate-200 truncate flex items-center gap-2">
            <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
            <span className="truncate">{referralLink}</span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => copyText(referralLink, "Referral link copied!")}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition"
            >
              <Copy className="w-4 h-4" /> Copy Link
            </button>
            <button
              type="button"
              onClick={() => copyText(referralCode, "Referral code copied!")}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition"
            >
              Copy Code
            </button>
          </div>
        </div>
      </div>

      {/* Card 2: Commission Rates */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-50 dark:bg-orange-950/50 text-[#f97316] flex items-center justify-center shrink-0">
            <Percent className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-extrabold">Commission Rates</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Earn <strong className="text-slate-800 dark:text-white">10% lifetime commission</strong> on every verified
              offerwall and survey completion made by your invited friends.
            </p>
          </div>
        </div>
        <span className="px-3.5 py-2 rounded-xl bg-orange-50 dark:bg-orange-950/50 text-[#f97316] text-lg font-black shrink-0 self-start sm:self-center">
          10%
        </span>
      </div>

      {/* Card 3: Last 30-Day Affiliate Commission Chart */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-extrabold">Last 30-Day affiliate commission</h2>
            <p className="text-xs text-slate-400">Daily verified commission credited to your wallet</p>
          </div>
          <span className="text-base font-black text-[#f97316]">{formatCoins(last30Total)}</span>
        </div>

        <div className="h-32 flex items-end gap-1 pt-2">
          {(last30Days.length > 0 ? last30Days : Array.from({ length: 30 }, (_, i) => ({ key: i, label: "", coins: 0 }))).map(
            (d, idx) => {
              const pct = Math.max(4, Math.round((Number(d.coins || 0) / maxDayCoins) * 100));
              return (
                <div
                  key={d.key || idx}
                  title={`${d.label || ""}: ${formatCoins(d.coins || 0)}`}
                  className="flex-1 flex flex-col items-center justify-end h-full group"
                >
                  <div
                    style={{ height: `${pct}%` }}
                    className={`w-full rounded-t-sm transition-all ${
                      Number(d.coins || 0) > 0
                        ? "bg-[#f97316] group-hover:bg-[#ea580c]"
                        : "bg-slate-100 dark:bg-slate-800"
                    }`}
                  />
                </div>
              );
            }
          )}
        </div>
      </div>

      {/* Card 4: Summary Rows */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: "Total Referrals", value: String(referrals.length) },
          { label: "Active Referrals", value: String(activeCount) },
          { label: "30-Day Commission", value: formatCoins(last30Total) },
          { label: "Lifetime Commission", value: formatCoins(userData?.referralCommissionEarned || 0) },
        ].map((stat) => (
          <div
            key={stat.label}
            className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4"
          >
            <p className="text-[11px] font-semibold text-slate-400">{stat.label}</p>
            <p className="text-base sm:text-lg font-black mt-1 text-slate-900 dark:text-white">{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Optional Apply Referral Code (only if user has no referrer yet) */}
      {!userData?.referredBy && (
        <form
          onSubmit={applyCode}
          className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-2.5"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
            <Gift className="w-4 h-4 text-[#f97316]" /> Invited by a friend?
          </div>
          <input
            type="text"
            value={refInput}
            onChange={(e) => setRefInput(e.target.value)}
            placeholder="Enter referral code..."
            className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs uppercase outline-none focus:border-[#f97316]"
          />
          <button
            type="submit"
            disabled={applying}
            className="px-4 py-2 rounded-xl bg-[#f97316] text-white text-xs font-bold disabled:opacity-60"
          >
            {applying ? "Applying..." : "Apply Code"}
          </button>
        </form>
      )}

      {/* Card 5: Your Referrals Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-extrabold flex items-center gap-2">
            <Users className="w-4 h-4 text-[#f97316]" /> Your Referrals ({referrals.length})
          </h2>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5 text-xs font-bold">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span>
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">Loading your referrals...</div>
        ) : referrals.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            No referrals yet. Share your link above to earn 10% lifetime commission!
          </div>
        ) : (
          <table className="w-full table-fixed text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-3 px-3 sm:px-4 w-[44%] font-bold">User</th>
                <th className="py-3 px-2 sm:px-4 w-[24%] font-bold">Status</th>
                <th className="py-3 px-3 sm:px-4 w-[32%] font-bold text-right">You Got</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm">
              {pagedReferrals.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 px-3 sm:px-4 truncate font-bold text-slate-800 dark:text-slate-100">
                    {r.name || "Member"}
                  </td>
                  <td className="py-3 px-2 sm:px-4">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.referralActivated
                          ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-500"
                      }`}
                    >
                      {r.referralActivated ? "Active" : "Joined"}
                    </span>
                  </td>
                  <td className="py-3 px-3 sm:px-4 text-right font-extrabold text-[#f97316]">
                    {formatCoins(r.commissionGeneratedCoins || 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
