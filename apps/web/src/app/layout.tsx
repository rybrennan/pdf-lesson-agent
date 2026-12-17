import type { Metadata } from "next";

import { Providers } from "@/components/Providers";
import "./globals.css";
import "@copilotkit/react-ui/styles.css";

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
    <html lang="en">
      <body className={"antialiased"}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
