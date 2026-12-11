import DemoToolbar from "../features/DemoToolbar";
import type { Metadata } from "next";
import ServiceFooter from "../features/ServiceFooter";
import "./globals.css";
import "./brand.css";
import "./offers.css";
import "./auth.css";
import "./account.css";
export const metadata: Metadata = {
  title: "观止云创TVC制作中心",
  icons: { icon: "/brand/guanzhi-logo-original.jpg" },
  description:
    "鄂尔多斯观止云创科技发展有限公司提供，云创算力支持视频创作、海报制作与提示词优化。",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body
        style={process.env.TVC_DEMO === "1" ? { paddingBottom: 90 } : undefined}
      >
        {children}
        <ServiceFooter />
        {process.env.TVC_DEMO === "1" && <DemoToolbar />}
      </body>
    </html>
  );
}
