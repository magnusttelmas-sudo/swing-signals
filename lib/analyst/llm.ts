// Optional: a language-model narrative written ONLY from the computed facts.
// Enabled when ANTHROPIC_API_KEY is set. The structured facts remain the source of truth in the UI.
import { env } from "../config";
import { secret } from "../secrets";
import type { Assessment } from "./assess";

export async function narrate(a: Assessment): Promise<string | null> {
  const key = await secret("anthropic", "ANTHROPIC_API_KEY");
  if (!key) return null;
  const facts = {
    price: a.price, bias: a.bias, score: a.score, scoreNote: a.scoreNote, trend: a.trend, volatility: a.volatility,
    components: a.components, verdicts: a.verdicts,
    levels: { supports: a.levels.daily.supports.map((l) => +l.price.toFixed(2)), resistances: a.levels.daily.resistances.map((l) => +l.price.toFixed(2)) },
    scenarios: a.scenarios, catalysts: a.catalysts.map((c) => ({ ...c, when: new Date(c.ts).toISOString() })), warnings: a.warnings,
    analogs: a.analogs ? { validation: a.analogs.validation, today: { ...a.analogs.today, examples: undefined } } : null,
  };
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: env.anthropicModel(),
      max_tokens: 700,
      system:
        "You are the desk analyst inside a personal gold (XAU/USD) research terminal. Write a concise market note (max 180 words, 3 short paragraphs: outlook, levels & scenarios, risks/catalysts). " +
        "Use ONLY the facts in the JSON. Do not add news, prices, probabilities or events that are not in it. Distinguish validated evidence from descriptive context. " +
        "If verdicts are NO TRADE, say so plainly. No disclaimers, no hype.",
      messages: [{ role: "user", content: JSON.stringify(facts) }],
    }),
  });
  if (!res.ok) return null;
  const j: any = await res.json();
  return j?.content?.map((c: any) => c.text).join("\n").trim() || null;
}
