import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";

const sans = Inter({
  variable: "--font-plaque-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const mono = JetBrains_Mono({
  variable: "--font-plaque-mono",
  subsets: ["latin"],
  weight: ["400", "600"],
});

export const metadata: Metadata = {
  title: "Golf Plaque · Fit Measurements",
  description:
    "Interactive 3D blueprint of a cast-bronze tee-marker plaque, with every measurement needed to CNC a tight-fit back pocket.",
  icons: {
    icon: "/GolfPlaque/icon.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#00274C",
  // Keep the measurement inputs above the on-screen keyboard on Android.
  interactiveWidget: "resizes-content",
};

export default function GolfPlaqueLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${sans.variable} ${mono.variable} contents`}>{children}</div>;
}
