export const CURRENCY_META = {
  USD: { code: "USD", sym: "$", rate: 1, dec: 2, label: "USD ($)" },
  COINS: { code: "COINS", sym: "🪙 ", rate: 1200000, dec: 0, label: "Coins" },
  BDT: { code: "BDT", sym: "৳", rate: 120, dec: 1, label: "BDT (৳)" },
  INR: { code: "INR", sym: "₹", rate: 84, dec: 1, label: "INR (₹)" },
  PKR: { code: "PKR", sym: "Rs ", rate: 278, dec: 0, label: "PKR (Rs)" },
  GBP: { code: "GBP", sym: "£", rate: 0.79, dec: 2, label: "GBP (£)" },
  EUR: { code: "EUR", sym: "€", rate: 0.92, dec: 2, label: "EUR (€)" },
  CAD: { code: "CAD", sym: "C$", rate: 1.38, dec: 2, label: "CAD (C$)" },
  AUD: { code: "AUD", sym: "A$", rate: 1.52, dec: 2, label: "AUD (A$)" },
  PHP: { code: "PHP", sym: "₱", rate: 58, dec: 1, label: "PHP (₱)" },
  IDR: { code: "IDR", sym: "Rp ", rate: 15800, dec: 0, label: "IDR (Rp)" },
  NGN: { code: "NGN", sym: "₦", rate: 1600, dec: 0, label: "NGN (₦)" },
  BRL: { code: "BRL", sym: "R$", rate: 5.7, dec: 2, label: "BRL (R$)" },
  MYR: { code: "MYR", sym: "RM ", rate: 4.4, dec: 2, label: "MYR (RM)" },
  SAR: { code: "SAR", sym: "SAR ", rate: 3.75, dec: 2, label: "SAR" },
  AED: { code: "AED", sym: "AED ", rate: 3.67, dec: 2, label: "AED" },
};

export const COUNTRY_TO_CURRENCY = {
  BD: "BDT", IN: "INR", PK: "PKR", US: "USD", GB: "GBP", CA: "CAD", AU: "AUD",
  PH: "PHP", ID: "IDR", NG: "NGN", BR: "BRL", MY: "MYR", SA: "SAR", AE: "AED",
  DE: "EUR", FR: "EUR", IT: "EUR", ES: "EUR", NL: "EUR",
};

export function formatCurrencyFromCoins(coinsAmount, currencyCode = "BDT", opts = {}) {
  const coins = Math.max(0, Number(coinsAmount) || 0);
  const code = String(currencyCode || "USD").toUpperCase();
  if (code === "COINS") {
    if (opts.compact && coins >= 1000000) {
      return "🪙 " + (coins / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
    }
    return (opts.noSymbol ? "" : "🪙 ") + Math.round(coins).toLocaleString();
  }
  const meta = CURRENCY_META[code] || CURRENCY_META.USD;
  const val = (coins / 1200000) * meta.rate;
  let formatted;
  if (opts.exactDecimals !== undefined) {
    formatted = val.toFixed(opts.exactDecimals);
  } else if (meta.dec === 0 || val >= 100) {
    formatted = Math.round(val).toLocaleString();
  } else if (val > 0) {
    formatted = meta.dec === 2 ? val.toFixed(2) : Number(val.toFixed(1)).toString();
  } else {
    formatted = meta.dec === 2 ? "0.00" : meta.dec === 1 ? "0.0" : "0";
  }
  return (opts.noSymbol ? "" : meta.sym) + formatted;
}
