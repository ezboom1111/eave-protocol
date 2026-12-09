import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Eave | 부산 부동산 지수 연동 수익 프로토콜",
  description:
    "원금은 국채에 보관하고 이자만 부산 7개 권역 주택·상가·오피스 지수 기준선에 나누는 Solana 기반 저축 프로토콜 (Busan Blockchain Hackathon 2026 · Track 02 Solana Venture)",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className="dark">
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
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#06080D] font-sans text-[#E1E2EA] antialiased selection:bg-[#10E5A0]/20 selection:text-[#70FFC0]">
        {children}
      </body>
    </html>
  );
}
