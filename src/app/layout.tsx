import type { Metadata, Viewport } from "next";
import { Anek_Latin, Anek_Devanagari } from "next/font/google";
import "./globals.css";

const latin = Anek_Latin({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--latin" });
const hindi = Anek_Devanagari({ subsets: ["devanagari"], variable: "--hindi", preload: false });

export const metadata: Metadata = { title: "Twiggy", description: "Order food by asking for it. Twiggy keeps to your diet, allergies and budget." };
export const viewport: Viewport = { themeColor: "#0c4a30", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en-IN" className={`${latin.variable} ${hindi.variable}`}><body>{children}</body></html>;
}
