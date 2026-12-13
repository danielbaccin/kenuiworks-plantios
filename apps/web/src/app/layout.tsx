import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "KenuiWorks Plantios",
  description: "Gestão e acompanhamento de plantios por núcleos e setores.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
