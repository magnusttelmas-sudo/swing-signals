"use client";
import { useRouter } from "next/navigation";
export default function MarkRead() {
  const r = useRouter();
  return <button className="btn sm" onClick={async () => { await fetch("/api/alerts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "read-all" }) }); r.refresh(); }}>Mark all read</button>;
}
