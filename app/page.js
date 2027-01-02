"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Sparkles, ShieldCheck, Wallet, ArrowRight } from "lucide-react";

export default function LandingPage() {
  const { user, authReady, signInWithGoogle } = useAuth();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (authReady && user) {
      router.replace("/dashboard/offers");
    }
  }, [authReady, user, router]);

  const handleLogin = async () => {
    setErr("");
    setLoading(true);
    try {
      await signInWithGoogle();
      router.replace("/dashboard/offers");
    } catch (e) {
      setErr(e?.message || "Sign-in failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-orange-50/60 via-white to-white dark:from-slate-950 dark:via-slate-950 dark:to-slate-900 flex flex-col">
      <header className="max-w-6xl w-full mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5 font-extrabold text-lg">
          <span className="w-9 h-9 rounded-xl bg-[#f97316] text-white flex items-center justify-center text-sm font-black">TR</span>
          <span>TakaReward <span className="text-[#f97316]">Pro</span></span>
        </div>
        <button
          type="button"
          onClick={handleLogin}
          disabled={loading}
          className="px-5 py-2 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-sm font-semibold transition shadow-xs"
        >
          {loading ? "Signing in..." : "Sign In"}
        </button>
      </header>

      <main className="flex-1 max-w-4xl mx-auto px-4 sm:px-6 py-16 sm:py-24 text-center flex flex-col items-center justify-center">
        <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-orange-100/80 dark:bg-orange-950/50 text-[#f97316] text-xs font-bold mb-5">
          <Sparkles className="w-3.5 h-3.5" /> Next.js Edition • 10 Verified Offerwalls
        </span>
        <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-900 dark:text-white leading-tight">
          Play Games, Complete Tasks &amp; Cash Out <span className="text-[#f97316]">Instantly</span>
        </h1>
        <p className="mt-4 text-sm sm:text-base text-slate-500 dark:text-slate-400 max-w-xl">
          Earn real rewards from 10 trusted offerwall partners and withdraw via USDT, USDC, Binance Pay, or bKash.
        </p>

        <div className="mt-8 flex flex-col sm:flex-row items-center gap-3">
          <button
            type="button"
            onClick={handleLogin}
            disabled={loading}
            className="px-7 py-3.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white font-bold text-sm sm:text-base shadow-md transition inline-flex items-center gap-2"
          >
            <span>{loading ? "Connecting..." : "Continue with Google"}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
        {err && <p className="mt-3 text-xs text-rose-500 font-semibold">{err}</p>}

        <div className="mt-14 grid grid-cols-1 sm:grid-cols-3 gap-4 w-full text-left">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5">
            <Sparkles className="w-5 h-5 text-[#f97316] mb-2" />
            <h3 className="font-bold text-sm">10 Live Offerwalls</h3>
            <p className="text-xs text-slate-500 mt-1">PubScale, PixyLabs, NoTik, ayeT-Studios, CPX Research, TimeWall &amp; more.</p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5">
            <Wallet className="w-5 h-5 text-[#f97316] mb-2" />
            <h3 className="font-bold text-sm">Global Cashouts</h3>
            <p className="text-xs text-slate-500 mt-1">Fast withdrawals via Polygon USDT/USDC, BEP20, Binance Pay, and bKash.</p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5">
            <ShieldCheck className="w-5 h-5 text-[#f97316] mb-2" />
            <h3 className="font-bold text-sm">10% Lifetime Affiliate</h3>
            <p className="text-xs text-slate-500 mt-1">Invite friends and earn 10% commission on every offer they complete forever.</p>
          </div>
        </div>
      </main>
    </div>
  );
}
