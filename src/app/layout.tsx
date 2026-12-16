import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import {
  APP_SUPPORT_LOCK_ACTIVE,
  SupportLockScreen,
} from "@/components/support-lock-screen";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Cardápio Arena Home Beach",
  description:
    "Peça bebidas e lanches direto da sua quadra ou mesa na Arena Home Beach.",
  icons: {
    icon: "/admin-icons/icon-192.png",
    apple: "/admin-icons/apple-touch-icon-180.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#a2cf9c",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="pt-BR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col selection:bg-[var(--brand-primary)] selection:text-[var(--brand-primary-foreground)]">
        {APP_SUPPORT_LOCK_ACTIVE ? <SupportLockScreen /> : children}
      </body>
    </html>
  );
}
