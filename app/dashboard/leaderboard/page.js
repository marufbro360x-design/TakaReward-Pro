"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { callWalletAction } from "@/lib/walletApi";
import { Trophy, Coins, HelpCircle, X, Flame, Users } from "lucide-react";

const DAILY_PRIZES = [120000, 60000, 30000, 15000, 10000];
const WEEKLY_PRIZES = [600000, 300000, 150000, 75000, 50000];

export default function LeaderboardPage() {
  const { user, formatCoins } = useAuth();
  const [mode, setMode] = useState("daily");
  const [data, setData] = useState({ daily: [], weekly: [], todayKey: "", weekKey: "" });
  const [loading, setLoading] = useState(true);
  const [showRules, setShowRules] = useState(false);

  useEffect(() => {
    if (!user?.uid) return;
    let active = true;
    setLoading(true);
    callWalletAction({ action: "get_challenge_leaderboard" })
      .then((res) => {
        if (!active) return;
        setData({
          daily: Array.isArray(res.daily) ? res.daily : [],
          weekly: Array.isArray(res.weekly) ? res.weekly : [],
          todayKey: res.todayKey || "",
          weekKey: res.weekKey || "",
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const rows = mode === "daily" ? data.daily : data.weekly;
  const prizes = mode === "daily" ? DAILY_PRIZES : WEEKLY_PRIZES;
  const totalPrizePool = prizes.reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-5">
      {/* Compact RewardJoy Inline Challenge Top Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-slate-600 dark:text-slate-300" />
            <div>
              <p className="text-[11px] font-semibold text-slate-400 leading-none">Total Prizes</p>
              <p className="text-base sm:text-lg font-black text-slate-900 dark:text-white leading-tight mt-0.5">
                {formatCoins(totalPrizePool)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowRules(true)}
            className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 transition"
          >
            <HelpCircle className="w-3.5 h-3.5" /> View Rules &amp; Stats
          </button>
        </div>

        <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setMode("daily")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
              mode === "daily" ? "bg-[#f97316] text-white shadow-sm" : "text-slate-500"
            }`}
          >
            <Flame className="w-3.5 h-3.5" /> Daily
          </button>
          <button
            type="button"
            onClick={() => setMode("weekly")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
              mode === "weekly" ? "bg-[#f97316] text-white shadow-sm" : "text-slate-500"
            }`}
          >
            <Users className="w-3.5 h-3.5" /> Weekly Affiliate
          </button>
        </div>
      </div>

      {/* Leaderboard Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-extrabold flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[#f97316]" />
            {mode === "daily" ? "Daily Earner Rankings" : "Weekly Affiliate Rankings"}
          </h2>
          <span className="text-[11px] font-semibold text-slate-400">
            {mode === "daily" ? data.todayKey : data.weekKey}
          </span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">Loading live leaderboard...</div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            No participants ranked yet for this period. Complete an offer to claim #1!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-3 px-4 font-bold">Rank</th>
                  <th className="py-3 px-4 font-bold">Player</th>
                  <th className="py-3 px-4 font-bold text-right">
                    {mode === "daily" ? "Earned Today" : "Team Earned"}
                  </th>
                  <th className="py-3 px-4 font-bold text-right">Prize</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm">
                {rows.slice(0, 25).map((r, i) => {
                  const isMe = r.uid === user?.uid;
                  const earned = mode === "daily" ? r.dailyEarnedCoins : r.weeklyTeamEarnedCoins;
                  const prize = prizes[i] || 0;
                  return (
                    <tr
                      key={r.uid || i}
                      className={isMe ? "bg-orange-50/70 dark:bg-orange-950/20" : ""}
                    >
                      <td className="py-3 px-4 font-black text-slate-700 dark:text-slate-200">
                        {i === 0 ? "🥇 #1" : i === 1 ? "🥈 #2" : i === 2 ? "🥉 #3" : `#${i + 1}`}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-orange-100 dark:bg-orange-950 text-[#f97316] font-bold text-xs flex items-center justify-center shrink-0">
                            {(r.name || "P")[0].toUpperCase()}
                          </div>
                          <span className="font-bold truncate max-w-[160px] sm:max-w-[260px]">
                            {r.name} {isMe ? "(You)" : ""}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-extrabold text-slate-800 dark:text-slate-100">
                        {formatCoins(earned)}
                      </td>
                      <td className="py-3 px-4 text-right font-extrabold text-[#f97316]">
                        {prize > 0 ? formatCoins(prize) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rules Modal */}
      {showRules && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowRules(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">Challenge Rules</h3>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4 leading-relaxed">
              <li>Every verified offerwall and survey completion automatically counts toward the Daily Challenge.</li>
              <li>Weekly Affiliate rankings track total verified earnings generated by your invited referrals.</li>
              <li>Self-referrals, VPN traffic, or chargebacked offers are disqualified automatically.</li>
              <li>Top 5 winners receive bonus credits directly to their wallet at the end of each cycle.</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
