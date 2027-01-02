"use client";
import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { auth, db, googleProvider, MASTER_ADMIN_EMAIL } from "@/lib/firebase";
import { COUNTRY_TO_CURRENCY, formatCurrencyFromCoins } from "@/lib/currency";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [userData, setUserData] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [currency, setCurrencyState] = useState("BDT");
  const [countryCode, setCountryCode] = useState("BD");
  const [darkMode, setDarkMode] = useState(false);

  // Capture ?ref= on initial visit & hydrate saved currency/theme
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const ref = params.get("ref") || params.get("invite");
      if (ref && ref.trim().length >= 4) {
        localStorage.setItem("tr_pending_ref", ref.trim().toUpperCase());
      }
      const savedCurr = localStorage.getItem("tr_currency");
      if (savedCurr) setCurrencyState(savedCurr);
      const savedTheme = localStorage.getItem("tr_theme");
      if (savedTheme === "dark") {
        setDarkMode(true);
        document.documentElement.classList.add("dark");
      }
      const det = JSON.parse(localStorage.getItem("tr_detected_country") || "{}");
      if (det && det.code) {
        setCountryCode(String(det.code).toUpperCase());
        if (!savedCurr && COUNTRY_TO_CURRENCY[det.code]) {
          setCurrencyState(COUNTRY_TO_CURRENCY[det.code]);
        }
      }
    } catch {}
  }, []);

  // Listen to Firebase Auth + live Firestore users/{uid}
  useEffect(() => {
    let unsubDoc = null;
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      if (unsubDoc) {
        unsubDoc();
        unsubDoc = null;
      }
      setUser(fbUser);
      if (fbUser) {
        unsubDoc = onSnapshot(
          doc(db, "users", fbUser.uid),
          (snap) => {
            if (snap.exists()) setUserData(snap.data());
            setAuthReady(true);
          },
          () => setAuthReady(true)
        );
      } else {
        setUserData(null);
        setAuthReady(true);
      }
    });
    return () => {
      unsubAuth();
      if (unsubDoc) unsubDoc();
    };
  }, []);

  const setCurrency = useCallback((code) => {
    const upper = String(code || "USD").toUpperCase();
    setCurrencyState(upper);
    try {
      localStorage.setItem("tr_currency", upper);
      localStorage.setItem("tr_currency_manual", "1");
    } catch {}
  }, []);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      try {
        localStorage.setItem("tr_theme", next ? "dark" : "light");
      } catch {}
      return next;
    });
  }, []);

  const signInWithGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
  }, []);

  const callWalletAction = useCallback(async (payload) => {
    if (!auth.currentUser) throw new Error("Not authenticated");
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/wallet-action", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }, []);

  const formatCoins = useCallback(
    (coins, opts = {}) => formatCurrencyFromCoins(coins, currency, opts),
    [currency]
  );

  const isAdmin = Boolean(
    user?.email && user.email.toLowerCase() === MASTER_ADMIN_EMAIL.toLowerCase()
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        userData,
        authReady,
        isAdmin,
        currency,
        setCurrency,
        countryCode,
        darkMode,
        toggleDarkMode,
        signInWithGoogle,
        logout,
        callWalletAction,
        formatCoins,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
