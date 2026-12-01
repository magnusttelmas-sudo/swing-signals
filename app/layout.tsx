import "./globals.css";
import type { Metadata, Viewport } from "next";
import { SideNav, TabBar } from "@/components/Nav";
import Ticker from "@/components/Ticker";
import { snapshot } from "@/lib/queries";
import { authEnabled, verifySession, COOKIE } from "@/lib/auth";
import { cookies } from "next/headers";

export const metadata: Metadata = {
  title: "Aurum · Gold Research Terminal",
  description: "Personal XAU/USD quantitative research and signal terminal",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "Aurum", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { themeColor: "#08090b", width: "device-width", initialScale: 1, viewportFit: "cover" };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const signedIn = !authEnabled() || (await verifySession((await cookies()).get(COOKIE)?.value));
  if (!signedIn) return (<html lang="en"><body><main className="content">{children}</main></body></html>);
  const snap = await snapshot();
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <aside className="side">
            <div className="brand"><div className="brand-mark" /><div><b>AURUM</b><small>Gold research terminal</small></div></div>
            <SideNav />
            <div className="side-foot">Research tool — not investment advice. All statistics are historical.</div>
          </aside>
          <div className="main">
            <header className="topbar"><Ticker initial={snap} /></header>
            {!authEnabled() && <div className="note bad" style={{ margin: "10px 20px 0" }}>APP_PASSWORD is not set — this terminal is unprotected. Set it before deploying.</div>}
            {snap === null && <div className="note bad" style={{ margin: "10px 20px 0" }}>Database not reachable. Check DATABASE_URL.</div>}
            <main className="content">{children}</main>
          </div>
        </div>
        <TabBar />
      </body>
    </html>
  );
}
