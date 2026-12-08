import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Eave — 원금은 국채에, 이자만 집값 기준선에 거는 주거 연동 저축",
  description:
    "청산 없이 이자만 나누는 Solana 기반 도시 주택지수 기준선 저축 프로토콜 (Busan Blockchain Hackathon 2026 · Track 2 Solana Venture)",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <head>
        <link
          rel="stylesheet"
          as="style"
          crossOrigin="anonymous"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="font-sans antialiased bg-white text-[#191F28] selection:bg-[#191F28] selection:text-white">
        {children}
      </body>
    </html>
  );
}
