import { RobotsTxtFile } from "@crawlee/utils";
import { EgressRefused, ROBOTS_TOKEN, type EgressHttpClient } from "./egress";

/**
 * robots.txt (RFC 9309), fetched through the SAME egress client as every page and parsed by Crawlee's own `RobotsTxtFile`. TWINS's decisions where the RFC leaves room are the conservative ones:
 *   200            parsed; the group for `TWINS-WebIntel` applies, else `*`;
 *   404 / 410      no robots file: everything may be fetched (RFC 9309 2.3.1.3);
 *   401/403/451/429 and any other 4xx, every 5xx, a network failure, a refused redirect or an oversized file: NOTHING is fetched from that host in this job (complete disallow).
 * `Crawl-delay` (not in the RFC, widely published) is honoured as a minimum spacing between requests, capped at 60 seconds.
 */
export type RobotsStatus = "PARSED" | "ALLOW_ALL" | "DISALLOW_ALL";
export interface RobotsDecision { origin: string; status: RobotsStatus; reason: string; crawlDelaySecs: number | null; httpStatus: number | null }
const MAX_ROBOTS_BYTES = 512_000;

/** Crawl-delay for our token (or `*`), from the raw text. Returns seconds (0 < d <= 60) or null. */
export function crawlDelayOf(text: string, token = ROBOTS_TOKEN): number | null {
  let groupUas: string[] = [], inRules = false, mine: number | null = null, star: number | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim(); if (!line) continue;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line); if (!m) continue;
    const key = (m[1] as string).toLowerCase(), val = (m[2] as string).trim();
    if (key === "user-agent") { if (inRules) { groupUas = []; inRules = false; } groupUas.push(val.toLowerCase()); continue; }
    inRules = true;
    if (key === "crawl-delay") { const n = Number(val); if (!Number.isFinite(n) || n <= 0) continue; const d = Math.min(n, 60); if (groupUas.includes(token.toLowerCase())) mine = d; else if (groupUas.includes("*") && star === null) star = d; }
  }
  return mine ?? star;
}

export class RobotsGate {
  private readonly files = new Map<string, { file: RobotsTxtFile | null; decision: RobotsDecision }>();
  constructor(private readonly client: EgressHttpClient) {}
  async load(pageUrl: string): Promise<RobotsDecision> {
    const origin = new URL(pageUrl).origin, have = this.files.get(origin); if (have) return have.decision;
    const at = `${origin}/robots.txt`;
    let decision: RobotsDecision, file: RobotsTxtFile | null = null;
    try {
      const r = await this.client.sendRequest({ url: at, method: "GET", headers: { accept: "text/plain" } });
      const body = typeof r.body === "string" ? r.body : "";
      if (r.statusCode === 200) {
        if (body.length > MAX_ROBOTS_BYTES) decision = { origin, status: "DISALLOW_ALL", reason: "ROBOTS_TOO_LARGE", crawlDelaySecs: null, httpStatus: 200 };
        else { file = RobotsTxtFile.from(at, body); decision = { origin, status: "PARSED", reason: "ROBOTS_PARSED", crawlDelaySecs: crawlDelayOf(body), httpStatus: 200 }; }
      } else if (r.statusCode === 404 || r.statusCode === 410) decision = { origin, status: "ALLOW_ALL", reason: "ROBOTS_ABSENT", crawlDelaySecs: null, httpStatus: r.statusCode };
      else decision = { origin, status: "DISALLOW_ALL", reason: `ROBOTS_HTTP_${r.statusCode}`, crawlDelaySecs: null, httpStatus: r.statusCode };
    } catch (e) {
      decision = { origin, status: "DISALLOW_ALL", reason: e instanceof EgressRefused ? `ROBOTS_${e.code}` : "ROBOTS_UNREACHABLE", crawlDelaySecs: null, httpStatus: null };
    }
    this.files.set(origin, { file, decision }); return decision;
  }
  /** Must be called after `load` for the URL's origin; an origin never loaded is refused (fail closed). */
  allowed(url: string): boolean {
    let origin: string; try { origin = new URL(url).origin; } catch { return false; }
    const f = this.files.get(origin); if (!f) return false;
    if (f.decision.status === "ALLOW_ALL") return true;
    if (f.decision.status === "DISALLOW_ALL" || !f.file) return false;
    return f.file.isAllowed(url, ROBOTS_TOKEN);
  }
  decisions(): RobotsDecision[] { return [...this.files.values()].map((f) => f.decision); }
  /** The strictest crawl delay among the hosts loaded so far. */
  crawlDelaySecs(): number | null { const d = [...this.files.values()].map((f) => f.decision.crawlDelaySecs).filter((x): x is number => x !== null); return d.length ? Math.max(...d) : null; }
}
