"use client";
import { createContext, useContext, useState, useCallback, useRef } from "react";
import { Check } from "lucide-react";

const ToastContext = createContext({ showToast: () => {} });

export function ToastProvider({ children }) {
  const [toast, setToast] = useState({ visible: false, message: "" });
  const timerRef = useRef(null);

  const showToast = useCallback((message) => {
    setToast({ visible: true, message: String(message || "Done!") });
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setToast((prev) => ({ ...prev, visible: false }));
    }, 2600);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        className={`fixed top-20 right-4 sm:right-6 z-[9999] bg-[#f97316] text-white font-semibold text-xs sm:text-[13px] px-4 py-3 rounded-lg shadow-[0_8px_24px_rgba(249,115,22,0.32)] flex items-center gap-2 pointer-events-none transition-all duration-200 ${
          toast.visible ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-2"
        }`}
      >
        <Check className="w-4 h-4 stroke-[3] shrink-0" />
        <span>{toast.message}</span>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
