"use client";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { SURVEY_PARTNERS } from "@/lib/offerwalls";
import { ClipboardList, ExternalLink, X, ShieldCheck, ArrowUpRight } from "lucide-react";

export default function SurveysPage() {
  const { user } = useAuth();
  const [activeWall, setActiveWall] = useState(null);

  const openPartner = (partner) => {
    if (!user?.uid) return;
    setActiveWall({ ...partner, url: partner.buildUrl(user.uid, user, "surveys") });
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-50 dark:bg-orange-950/50 text-[#f97316] flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight">Paid Surveys</h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Share your honest opinions with top research partners and earn instant rewards.
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold shrink-0">
          <ShieldCheck className="w-4 h-4" />
          No VPN / Consistent Answers
        </div>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {SURVEY_PARTNERS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => openPartner(p)}
            className="group text-left bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-orange-300 dark:hover:border-orange-700 rounded-2xl p-5 flex flex-col justify-between gap-4 transition hover:-translate-y-0.5 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <div
                className={`w-11 h-11 rounded-xl bg-gradient-to-br ${p.accent} text-white font-black text-sm flex items-center justify-center shadow-sm`}
              >
                {p.name.slice(0, 2).toUpperCase()}
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-orange-50 dark:bg-orange-950/50 text-[#f97316] text-[11px] font-bold">
                {p.badge}
              </span>
            </div>
            <div>
              <h2 className="text-base font-extrabold group-hover:text-[#f97316] transition">{p.name}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {p.description}
              </p>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs font-bold text-[#f97316]">
              <span>Open Survey Wall</span>
              <ArrowUpRight className="w-4 h-4" />
            </div>
          </button>
        ))}
      </div>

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
                <h3 className="text-sm font-extrabold">{activeWall.name} Surveys</h3>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={activeWall.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold flex items-center gap-1"
                >
                  New Tab <ExternalLink className="w-3.5 h-3.5" />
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
