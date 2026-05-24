import "./globals.css";
import type { ReactNode } from "react";

export const metadata = {
  title: "AudioScratch2",
  description: "Локальная расшифровка и суммаризация аудио"
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
