import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "KenuiWorks | Gestão de Plantios",
  description: "Gestão e acompanhamento de plantios por núcleos e setores.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
