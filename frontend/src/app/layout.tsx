import type { Metadata } from "next";
import { DM_Mono, DM_Sans, Montserrat } from "next/font/google";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { AuthProvider } from "@/components/providers/AuthProvider";
import appleIcon from "@/assets/brand/apple-icon.png";
import icon from "@/assets/brand/icon.png";
import "./globals.css";

const dmSans = DM_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-dm-sans",
});

const montserrat = Montserrat({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  display: "swap",
  variable: "--font-montserrat",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-dm-mono",
});

export const metadata: Metadata = {
  title: "Fortuna",
  description: "Manage your finances in one place",
  // Imported, so they get hashed /_next/static URLs that browsers keep for a
  // year (app/icon.png files are served with max-age=0).
  icons: {
    icon: [{ url: icon.src, sizes: `${icon.width}x${icon.height}`, type: "image/png" }],
    apple: [{ url: appleIcon.src, sizes: `${appleIcon.width}x${appleIcon.height}`, type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${dmSans.variable} ${montserrat.variable} ${dmMono.variable}`}
    >
      <body className={dmSans.className}>
        <AuthProvider>
          <ThemeProvider>{children}</ThemeProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
