import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

/** The fonts ship with the app (Inter and JetBrains Mono, latin subset), so it never fetches them. */
const inter = localFont({
  variable: "--font-inter",
  display: "swap",
  src: [
    { path: "./fonts/Inter-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/Inter-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/Inter-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/Inter-700.woff2", weight: "700", style: "normal" },
    { path: "./fonts/Inter-800.woff2", weight: "800", style: "normal" },
    { path: "./fonts/Inter-900.woff2", weight: "900", style: "normal" },
  ],
});

const monoFace = localFont({
  variable: "--font-mono-face",
  display: "swap",
  src: [
    { path: "./fonts/JetBrainsMono-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/JetBrainsMono-500.woff2", weight: "500", style: "normal" },
  ],
});

export const metadata: Metadata = {
  // What the browser tab reads. Pages that set their own title get the suffix.
  title: {
    default: "Ad Researcher",
    template: "%s",
  },
  description: "Collect public Meta Ad Library ads, label each one with Jev, and see which patterns stay live the longest. Runs on your own computer.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${monoFace.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
