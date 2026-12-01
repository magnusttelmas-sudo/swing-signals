import * as wp from "web-push";
const webpush: typeof import("web-push") = (wp as any).default ?? wp;
import nodemailer from "nodemailer";
import { env } from "../config";
import { q } from "../db";
import { secret, vapidKeys } from "../secrets";

export interface Msg { title: string; body: string; url?: string; tag?: string }

export async function sendPush(m: Msg): Promise<{ sent: number; error?: string }> {
  const vk = await vapidKeys();
  webpush.setVapidDetails(env.vapidSubject(), vk.publicKey, vk.privateKey);
  const subs = await q<{ endpoint: string; keys: any }>(`SELECT endpoint, keys FROM push_subscriptions`);
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(m), { TTL: 3600, urgency: "high" });
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await q(`DELETE FROM push_subscriptions WHERE endpoint=$1`, [s.endpoint]);
    }
  }
  return { sent };
}

export async function sendEmail(m: Msg): Promise<{ ok: boolean; error?: string }> {
  const to = await secret("email_to", "ALERT_EMAIL_TO");
  const resend = await secret("resend", "RESEND_API_KEY");
  if (!to) return { ok: false, error: "ALERT_EMAIL_TO not set" };
  const link = m.url && env.appUrl() ? `${env.appUrl().replace(/\/$/, "")}${m.url}` : null;
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:520px"><h2 style="margin:0 0 8px">${esc(m.title)}</h2><pre style="white-space:pre-wrap;font:14px/1.45 ui-monospace,Menlo,monospace;background:#f6f6f4;padding:12px;border-radius:8px">${esc(m.body)}</pre>${link ? `<p><a href="${link}">Open in Aurum</a></p>` : ""}</div>`;
  try {
    if (resend) {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resend}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: env.emailFrom(), to: [to], subject: m.title, text: m.body + (link ? `\n\n${link}` : ""), html }),
      });
      return r.ok ? { ok: true } : { ok: false, error: `Resend ${r.status}: ${(await r.text()).slice(0, 200)}` };
    }
    if (env.smtpUrl()) {
      await nodemailer.createTransport(env.smtpUrl()).sendMail({ from: env.emailFrom(), to, subject: m.title, text: m.body, html });
      return { ok: true };
    }
    return { ok: false, error: "No RESEND_API_KEY or SMTP_URL configured" };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
