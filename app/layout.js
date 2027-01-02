import "./globals.css";
import { AuthProvider } from "@/components/AuthProvider";
import { ToastProvider } from "@/components/Toast";

export const metadata = {
  title: "TakaReward Pro — Online Rewards & Paid Offers",
  description: "Earn USDT, USDC & bKash rewards by playing mobile games, taking surveys, and completing verified offerwall tasks.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <AuthProvider>
          <ToastProvider>{children}</ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
