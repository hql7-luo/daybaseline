import type { Metadata, Viewport } from "next";
import { ServiceWorker } from "../components/service-worker";
import { DEMO_EDITION } from "../lib/public-config";
import "./globals.css";
import "./analytics.css";
import "./training-editor.css";
import "./strength-insights.css";
import "./health-advice.css";
import "./training-cycle.css";
import "./daybaseline.css";

export const metadata: Metadata = {
  title: "DayBaseline",
  description: "Sleep, nutrition, training and weight in one daily view.",
  manifest: DEMO_EDITION ? "/manifest.en.webmanifest" : "/manifest.webmanifest",
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "DayBaseline" },
};

export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1b1e" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang={DEMO_EDITION ? "en" : "zh-CN"} data-theme="light" suppressHydrationWarning>
    <body>{children}<ServiceWorker/></body>
  </html>;
}
