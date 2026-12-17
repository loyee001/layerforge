import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "3D 打印申请 · 造物工坊",
  description: "写下你想打印的物品名称，选择颜色和速度，提交 3D 打印申请。",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({ children }: {children: React.ReactNode}) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
