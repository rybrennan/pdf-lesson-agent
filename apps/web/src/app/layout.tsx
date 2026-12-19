import type { Metadata } from "next";
import { Fraunces, Inter } from "next/font/google";

import { Providers } from "@/components/Providers";
import "./globals.css";
import "@copilotkit/react-ui/styles.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const displaySerif = Fraunces({
  subsets: ["latin"],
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
      {/* Browser extensions such as Loom add attributes to <body> before React
          loads. That is not a bug in this app, so the mismatch is not reported. */}
      <body className="antialiased" suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
