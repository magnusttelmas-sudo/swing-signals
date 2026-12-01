"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export const NAV = [
  { href: "/", label: "Terminal", ico: "◉" },
  { href: "/chart", label: "Chart", ico: "▥" },
  { href: "/analyst", label: "Analyst", ico: "✦" },
  { href: "/signals", label: "Signals", ico: "⇅" },
  { href: "/lab", label: "Strategy Lab", ico: "⚗" },
  { href: "/macro", label: "Macro", ico: "◎" },
  { href: "/performance", label: "Performance", ico: "◔" },
  { href: "/alerts", label: "Alerts", ico: "◈" },
  { href: "/settings", label: "Settings", ico: "⚙" },
];
const MOBILE = ["/", "/chart", "/signals", "/analyst", "/alerts"];

export function SideNav() {
  const p = usePathname();
  return (
    <nav className="nav">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} className={p === n.href ? "on" : ""}>
          <span className="ico">{n.ico}</span>{n.label}
        </Link>
      ))}
    </nav>
  );
}
export function TabBar() {
  const p = usePathname();
  return (
    <nav className="tabbar">
      {NAV.filter((n) => MOBILE.includes(n.href)).map((n) => (
        <Link key={n.href} href={n.href} className={p === n.href ? "on" : ""}>
          <span className="ico">{n.ico}</span>{n.label.split(" ")[0]}
        </Link>
      ))}
    </nav>
  );
}
