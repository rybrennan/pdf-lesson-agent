import type { Metadata } from "next";
import { Instrument_Serif, Inter } from "next/font/google";

import { Providers } from "@/components/Providers";
import "./globals.css";
import "@copilotkit/react-ui/styles.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const displaySerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-display-serif",
});

export const metadata: Metadata = {
  title: "PDF to lesson",
  description:
    "Upload a PDF, approve a lesson plan, then work through questions written from the document.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${displaySerif.variable}`}>
      <body className="antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
