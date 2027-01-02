"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  FileText, ClipboardList, Sparkles, MousePointerClick,
  Trophy, Users, Wallet, LayoutGrid, User, Menu, X,
  Bell, Clock, Moon, Sun, LogOut, ChevronDown
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";

const NAV_ITEMS = [
  { href: "/dashboard/offers", label: "Offers", icon: FileText },
  { href: "/dashboard/surveys", label: "Surveys", icon: ClipboardList },
  { href: "/dashboard/offers/my-offers", label: "My Offers", icon: Sparkles },
  { href: "/dashboard/browsing", label: "Browsing", icon: MousePointerClick },
  { href: "/dashboard/leaderboard", label: "Challenge", icon: Trophy },
  { href: "/dashboard/referrals", label: "Affiliate", icon: Users },
  { href: "/dashboard/cashout", label: "Cashout", icon: Wallet },
  { href: "/dashboard/overview", label: "Dashboard", icon: LayoutGrid },
  { href: "/dashboard/profile", label: "Profile", icon: User },
];

export default function DashboardShell({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, userData, authReady, currency, setCurrency, darkMode, toggleDarkMode, logout, formatCoins } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [clockText, setClockText] = useState("");

  useEffect(() => {
    if (authReady && !user) {
      router.replace("/");
    }
  }, [authReady, user, router]);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      const mm = String(now.getMonth() + 1).padStart(2, "0");
      const dd = String(now.getDate()).padStart(2, "0");
      const hh = String(now.getHours()).padStart(2, "0");
      const mi = String(now.getMinutes()).padStart(2, "0");
      const ss = String(now.getSeconds()).padStart(2, "0");
      setClockText(`${mm}.${dd} ${hh}:${mi}:${ss}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const coins = Number(userData?.coins || 0);
  const displayName = userData?.name || user?.displayName || "Member";

  return (
    <div className="min-h-screen flex flex-col bg-[#f8f9fb] dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Header */}
      <header className="sticky top-0 z-30 h-16 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 px-3.5 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="lg:hidden w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <Link href="/dashboard/offers" className="flex items-center gap-2.5 font-extrabold text-base sm:text-lg tracking-tight">
            <span className="w-9 h-9 rounded-xl bg-[#f97316] text-white flex items-center justify-center shadow-xs text-sm font-black">TR</span>
            <span className="hidden sm:inline">TakaReward <span className="text-[#f97316]">Pro</span></span>
          </Link>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* Balance Pill */}
          <Link
            href="/dashboard/cashout"
            className="px-3.5 py-1.5 rounded-full bg-orange-50 dark:bg-orange-950/40 border border-orange-200/80 dark:border-orange-800/50 text-xs sm:text-sm font-extrabold text-slate-800 dark:text-orange-100 flex items-center gap-1.5"
          >
            <span className="w-5 h-5 rounded-full bg-amber-400 text-amber-950 text-[11px] font-black inline-flex items-center justify-center">$</span>
            <span>{formatCoins(coins)}</span>
          </Link>

          <button
            type="button"
            onClick={toggleDarkMode}
            className="w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-[#f97316] transition"
            aria-label="Toggle theme"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Profile / Currency Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full border border-slate-200 dark:border-slate-700 hover:border-orange-300 transition"
            >
              <div className="w-7 h-7 rounded-full bg-[#f97316]/15 text-[#f97316] font-bold text-xs flex items-center justify-center">
                {displayName.slice(0, 1).toUpperCase()}
              </div>
              <span className="hidden sm:inline text-xs font-bold max-w-[110px] truncate">{displayName}</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-lg p-2 z-50 space-y-1">
                <div className="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">Currency</div>
                {["BDT", "USD", "COINS"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => { setCurrency(c); setMenuOpen(false); }}
                    className={`w-full text-left px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      currency === c ? "bg-orange-50 dark:bg-orange-950/40 text-[#f97316]" : "hover:bg-slate-50 dark:hover:bg-slate-800"
                    }`}
                  >
                    {c === "BDT" ? "৳ BDT" : c === "USD" ? "$ USD" : "🪙 Coins"}
                  </button>
                ))}
                <div className="border-t border-slate-100 dark:border-slate-800 my-1" />
                <button
                  type="button"
                  onClick={async () => { setMenuOpen(false); await logout(); router.replace("/"); }}
                  className="w-full text-left px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2"
                >
                  <LogOut className="w-3.5 h-3.5" /> Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-56 shrink-0 flex-col bg-white dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800 p-3.5 justify-between">
          <nav className="space-y-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13px] font-semibold transition ${
                    active
                      ? "bg-[#f97316] text-white shadow-[0_4px_12px_rgba(249,115,22,0.28)]"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {clockText && (
            <div className="px-3 py-2 text-xs font-medium text-slate-400 flex items-center gap-2">
              <Clock className="w-3.5 h-3.5" />
              <span>{clockText}</span>
            </div>
          )}
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
            <aside className="relative w-64 max-w-[80vw] bg-white dark:bg-slate-900 h-full p-4 flex flex-col justify-between shadow-xl">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <span className="font-extrabold text-base">TakaReward <span className="text-[#f97316]">Pro</span></span>
                  <button type="button" onClick={() => setMobileOpen(false)} className="p-1 text-slate-400">
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <nav className="space-y-1">
                  {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition ${
                          active ? "bg-[#f97316] text-white" : "text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </nav>
              </div>
              {clockText && (
                <div className="px-3 py-2 text-xs text-slate-400 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{clockText}</span>
                </div>
              )}
            </aside>
          </div>
        )}

        {/* Main Content */}
        <main className="flex-1 min-w-0 px-3.5 sm:px-7 pt-3 sm:pt-5 pb-10">
          <div className="max-w-[1120px] mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}
