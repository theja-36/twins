/**
 * The line-art and motion system (7 Dec 2026): every illustration is decoration only (hidden from assistive technology, not focusable, no text), carries no inline style
 * (the CSP), no SMIL, and shows green / red / a loop only through the state it is given. The stylesheet is checked as text: tokens only, compositor-friendly
 * properties only, every endless animation gated by data-live, and nothing that could re-anchor a dialog.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArtSlot, BrokerConnectionArt, DataFlowArt, DecisionArt, LoadingArt, PortfolioArt, ProfitLossArt, RiskShieldArt, SignalArt, TradingChartArt } from "./art";
import { PAGE_ART, PageArt, artForPath, type PageArtName } from "./pageArt";
import { Empty, Loading, PageHeader } from "./ui";

const html = (el: ReactElement): string => renderToStaticMarkup(el);
const root = (m: string): string => m.slice(0, m.indexOf(">") + 1);
const ALL: Array<[string, ReactElement]> = [
  ["TradingChartArt", <TradingChartArt key="a" />], ["TradingChartArt live", <TradingChartArt key="b" live />], ["SignalArt", <SignalArt key="c" />], ["SignalArt live", <SignalArt key="d" live />],
  ["PortfolioArt", <PortfolioArt key="e" />], ["PortfolioArt ok", <PortfolioArt key="f" tone="ok" />], ["ProfitLossArt", <ProfitLossArt key="g" />], ["ProfitLossArt up", <ProfitLossArt key="h" trend="up" />],
  ["ProfitLossArt down", <ProfitLossArt key="i" trend="down" />], ["DecisionArt", <DecisionArt key="j" />], ["RiskShieldArt", <RiskShieldArt key="k" />], ["RiskShieldArt ok", <RiskShieldArt key="l" tone="ok" />],
  ["RiskShieldArt bad", <RiskShieldArt key="m" tone="bad" />], ["BrokerConnectionArt", <BrokerConnectionArt key="n" />], ["BrokerConnectionArt ok", <BrokerConnectionArt key="o" tone="ok" />],
  ["BrokerConnectionArt bad", <BrokerConnectionArt key="p" tone="bad" />], ["BrokerConnectionArt off", <BrokerConnectionArt key="q" tone="off" />], ["DataFlowArt", <DataFlowArt key="r" />],
  ["DataFlowArt ok", <DataFlowArt key="s" tone="ok" />], ["DataFlowArt bad", <DataFlowArt key="t" tone="bad" />], ["DataFlowArt off", <DataFlowArt key="u" tone="off" />], ["LoadingArt", <LoadingArt key="v" />],
];

describe("line art: decoration only", () => {
  it.each(ALL)("%s is one hidden, unfocusable SVG with no text, no inline style and no SMIL", (_name, el) => {
    const m = html(el), r = root(m);
    expect(m.startsWith("<svg ")).toBe(true);
    expect(m.match(/<svg/g)).toHaveLength(1);
    expect(r).toContain('class="art"');
    expect(r).toContain('aria-hidden="true"');
    expect(r).toContain('focusable="false"');
    expect(r).toMatch(/viewBox="0 0 \d+ \d+"/);
    expect(m).not.toMatch(/\sstyle=/);
    expect(m).not.toMatch(/<style|<animate|<set\b|<title|<desc|<text|<a\b|<image|<foreignObject|<script/);
    expect(m).not.toMatch(/\s(role|tabindex|id|href|on[a-z]+)=/i);
    expect(m.replace(/<[^>]+>/g, "").trim()).toBe(""); // no text node at all: an exact-text assertion on a host is unaffected
    expect(m).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|(stroke|fill)="(?!none)/i); // colour comes from the stylesheet's tokens, never from the markup
  });

  it.each(ALL)("%s: every drawn part has pathLength 1, so one rule draws it and it is complete with animations off", (_name, el) => {
    const parts = html(el).match(/<(path|rect|circle|ellipse)\b[^>]*>/g) ?? [];
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) if (/class="[^"]*\ba-draw\b/.test(p)) expect(p).toContain('pathLength="1"');
  });
});

describe("line art: colour and loops follow a real state", () => {
  it("is blue and still when no state is given", () => {
    for (const el of [<TradingChartArt key="a" />, <SignalArt key="b" />, <PortfolioArt key="c" />, <DecisionArt key="d" />, <RiskShieldArt key="e" />, <BrokerConnectionArt key="f" />, <DataFlowArt key="g" />, <ProfitLossArt key="h" />, <LoadingArt key="i" />]) {
      const r = root(html(el));
      expect(r).not.toContain("data-tone");
      expect(r).not.toContain("data-live");
    }
  });
  it("takes its tone only from the prop", () => {
    expect(root(html(<PortfolioArt tone="ok" />))).toContain('data-tone="ok"');
    expect(root(html(<RiskShieldArt tone="bad" />))).toContain('data-tone="bad"');
    expect(root(html(<DataFlowArt tone="off" />))).toContain('data-tone="off"');
    expect(root(html(<DecisionArt tone="ok" />))).toContain('data-tone="ok"');
  });
  it("draws a profit green and rising, a loss red and falling, and no result level and blue", () => {
    const up = html(<ProfitLossArt trend="up" />), down = html(<ProfitLossArt trend="down" />), flat = html(<ProfitLossArt />);
    expect(root(up)).toContain('data-trend="up"'); expect(root(up)).toContain('data-tone="ok"'); expect(up).toContain("M78 29L90 19 104 9");
    expect(root(down)).toContain('data-trend="down"'); expect(root(down)).toContain('data-tone="bad"'); expect(down).toContain("M78 29L90 38 104 47");
    expect(root(flat)).toContain('data-trend="flat"'); expect(root(flat)).not.toContain("data-tone"); expect(flat).not.toMatch(/class="kt /);
  });
  it("loops only when it is live: waiting signals, a verified broker session, data arriving", () => {
    expect(root(html(<SignalArt live />))).toContain('data-live=""');
    expect(root(html(<SignalArt live={false} />))).not.toContain("data-live");
    expect(root(html(<TradingChartArt live />))).toContain('data-live=""');
    for (const [Art, name] of [[BrokerConnectionArt, "broker"], [DataFlowArt, "data"]] as const) {
      const ok = html(<Art tone="ok" />);
      expect(root(ok), name).toContain('data-live=""'); expect(ok, name).toContain('class="l-flow"');
      for (const tone of ["bad", "off", undefined] as const) { const m = html(<Art tone={tone} />); expect(root(m), name).not.toContain("data-live"); expect(m, name).not.toContain("l-flow"); }
    }
  });
  it("shows a broken link for a failed or missing connection and a whole one otherwise", () => {
    expect(html(<BrokerConnectionArt tone="bad" />)).toContain("M48 23H57M69 23H78");
    expect(html(<BrokerConnectionArt tone="off" />)).toContain("M48 23H57M69 23H78");
    expect(html(<BrokerConnectionArt tone="ok" />)).toContain('d="M48 23H78"');
    expect(html(<BrokerConnectionArt />)).toContain('d="M48 23H78"');
    expect(html(<DataFlowArt tone="off" />)).toContain("M30 27H37M47 27H54");
    expect(html(<DataFlowArt />)).toContain('d="M30 27H54"');
    expect(html(<RiskShieldArt tone="bad" />)).toContain("M54 21L66 33M66 21L54 33"); // a cross, not a check, while trading is halted
    expect(html(<RiskShieldArt tone="ok" />)).toContain("M51.5 27.5l6 6 11-12.5");
  });
});

describe("where an illustration sits", () => {
  it("ArtSlot is a hidden span that names its fit", () => {
    const m = html(<ArtSlot fit="hero"><TradingChartArt /></ArtSlot>);
    expect(m.startsWith('<span class="art-slot" data-fit="hero" aria-hidden="true"><svg ')).toBe(true);
    expect(html(<ArtSlot><SignalArt /></ArtSlot>)).toContain('data-fit="head"');
  });
  it("maps the named pages to their illustration and ignores the query", () => {
    const want: Record<string, PageArtName> = { "/approvals": "signal", "/portfolio": "portfolio", "/live": "portfolio", "/what-if": "results", "/signals": "signal", "/decisions": "decision", "/paper": "portfolio", "/performance": "results", "/capital-risk": "shield", "/brokers": "broker", "/integrations": "data", "/admin/operations": "chart", "/opportunities": "signal", "/admin/observability": "data" };
    for (const [p, a] of Object.entries(want)) expect(artForPath(p), p).toBe(a);
    expect(artForPath("/admin/operations?s=alerts")).toBe("chart");
    expect(artForPath("/integrations?view=all#x")).toBe("data");
    expect(artForPath("/signals/")).toBe("signal");
    for (const p of [null, undefined, "", "/", "/account", "/settings", "/login", "/decisions/8f1c", "/admin/users"]) expect(artForPath(p), String(p)).toBeNull();
    for (const name of new Set(Object.values(PAGE_ART))) expect(html(<PageArt name={name} />), name).toMatch(/^<svg class="art" data-art="[a-z-]+"[^>]* viewBox="0 0 120 56"/);
  });
  it("a header illustration is neutral (no tone, no loop) until it is given a state, and then shows exactly that state", () => {
    for (const name of new Set(Object.values(PAGE_ART))) { const r = root(html(<PageArt name={name} />)); expect(r, name).not.toContain("data-tone"); expect(r, name).not.toContain("data-live"); }
    expect(root(html(<PageArt name="signal" state={{ live: true }} />))).toContain('data-live=""');
    expect(root(html(<PageArt name="shield" state={{ tone: "bad" }} />))).toContain('data-tone="bad"');
    expect(root(html(<PageArt name="broker" state={{ tone: "ok" }} />))).toMatch(/data-tone="ok".*data-live=""/);
    expect(root(html(<PageArt name="data" state={{ tone: "off" }} />))).toContain('data-tone="off"');
    expect(root(html(<PageArt name="results" state={{ trend: "down" }} />))).toMatch(/data-tone="bad" data-trend="down"/);
    expect(root(html(<PageArt name="portfolio" state={{ trend: "up", live: true }} />))).not.toMatch(/data-(tone|live|trend)/); // a state an illustration has no part for is ignored
  });
  it("PageHeader keeps its structure and lays a given illustration over the text column", () => {
    const plain = html(<PageHeader title="Signals" sub="Every signal." art={null} />);
    expect(plain).toBe('<header class="page-head"><div class="art-host"><h1 class="page-title">Signals</h1><p class="page-sub">Every signal.</p></div></header>');
    const withArt = html(<PageHeader title="Signals" sub="Every signal." art={<ArtSlot><SignalArt /></ArtSlot>} />);
    expect(withArt.replace(/<span class="art-slot".*<\/span>/, "")).toBe(plain);
    expect(withArt.match(/<h1/g)).toHaveLength(1);
    expect(html(<PageHeader title="Account" sub="x" />)).toBe('<header class="page-head"><div class="art-host"><h1 class="page-title">Account</h1><p class="page-sub">x</p></div></header>'); // no address, no illustration
  });
  it("an empty state shows its illustration in the existing icon place and keeps its words", () => {
    const m = html(<Empty title="No signals yet" icon={<SignalArt />}>They appear here.</Empty>);
    expect(m.startsWith('<div class="state" role="status"><span class="state-icon" aria-hidden="true"><svg class="art" data-art="signal"')).toBe(true);
    expect(m.endsWith("</svg></span><h3>No signals yet</h3><p>They appear here.</p></div>")).toBe(true);
  });
  it("a loading placeholder keeps its role, its label and its four bars", () => {
    const m = html(<Loading label="Loading your signals" />);
    expect(m.startsWith('<div class="skeleton" role="status" aria-label="Loading your signals"><i></i><i></i><i></i><i></i><svg class="art" data-art="loading"')).toBe(true);
    expect(m).toContain('aria-hidden="true"');
  });
});

describe("motion.css", () => {
  const dir = join(process.cwd(), "src"), css = readFileSync(join(dir, "design/motion.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""), tokens = readFileSync(join(dir, "design/tokens.css"), "utf8");
  const rules = css.split("}").map((r) => r.trim()).filter(Boolean);
  it("is loaded after the other design files", () => {
    const g = readFileSync(join(dir, "styles/globals.css"), "utf8");
    expect(g.trim().endsWith('@import "../design/motion.css";')).toBe(true);
  });
  it("uses tokens only: no colour literal, and every art and motion token exists", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    const used = new Set(css.match(/var\(--[a-z0-9-]+/g)?.map((v) => v.slice(4)));
    const local = new Set(["--art-keep", "--art-w"]); // set and read inside motion.css
    for (const v of used) if (!local.has(v)) expect(tokens, v).toContain(`${v}:`);
    for (const v of ["--art-line", "--art-soft", "--art-fill", "--art-mute", "--art-up", "--art-down", "--m-fast", "--m-card", "--m-tab", "--lift"]) expect(tokens.split(':root[data-theme="dark"]')[0], v).toContain(`${v}:`);
    expect(tokens.split(':root[data-theme="dark"]')[1]).toContain("--art-soft:"); // the mixed strokes are restated for the dark surface
  });
  it("animates compositor-friendly properties only", () => {
    const frames = css.match(/@keyframes [a-z-]+ \{[^@]*?\} \}/g) ?? [];
    expect(frames.length).toBeGreaterThanOrEqual(10);
    for (const f of frames) for (const prop of f.match(/[a-z-]+(?=:)/g) ?? []) expect(["opacity", "transform", "stroke-dashoffset", "fill-opacity", "border-bottom-color"], f).toContain(prop);
    expect(css).not.toMatch(/transition:[^;]*\b(width|height|top|left|right|bottom|margin|padding|font|all)\b/);
  });
  it("lets nothing loop unless the illustration is live", () => {
    const endless = rules.filter((r) => /\binfinite\b/.test(r));
    expect(endless.length).toBeGreaterThanOrEqual(3);
    for (const r of endless) expect(r.split("{")[0], r).toContain("[data-live]");
  });
  it("keeps every drawing and every pulse inside the owner's timings", () => {
    const ms = (re: RegExp) => [...css.matchAll(re)].map((m) => Number(m[1]));
    for (const d of ms(/art-draw (\d+)ms/g).concat(ms(/\.d-[sl] \{ animation-duration: (\d+)ms/g))) { expect(d).toBeGreaterThanOrEqual(800); expect(d).toBeLessThanOrEqual(1400); }
    for (const d of ms(/art-(?:ring|wave|flow) (\d+)ms/g)) { expect(d).toBeGreaterThanOrEqual(2000); expect(d).toBeLessThanOrEqual(3200); }
    const steps = ms(/\.art \.t\d+ \{ animation-delay: (\d+)ms/g);
    expect(steps).toHaveLength(12);
    for (const d of steps) expect(d).toBeLessThanOrEqual(1100); // the last part starts by 1.1 s and draws for at most 1.4 s: every finite animation ends well inside the browser suite's 5 s settle wait
    expect(css).toMatch(/art-in 640ms/);
    for (const [v, lo, hi] of [["--m-fast", 150, 200], ["--m-card", 200, 300], ["--m-tab", 150, 250]] as const) { const n = Number(new RegExp(`${v}: (\\d+)ms`).exec(tokens)?.[1]); expect(n, v).toBeGreaterThanOrEqual(lo); expect(n, v).toBeLessThanOrEqual(hi); }
  });
  it("never transforms a container that may hold a dialog, a row, a figure or a badge", () => {
    const moved = rules.filter((r) => /transform:\s*(translate|scale|rotate)/.test(r.split("{").slice(1).join("{")) && !r.startsWith("@keyframes") && !/^(from|to|\d+%)/.test(r));
    for (const r of moved) {
      const sel = r.slice(r.lastIndexOf("@media") >= 0 ? r.indexOf("{", r.lastIndexOf("@media")) + 1 : 0).split("{")[0] ?? "";
      for (const one of sel.split(",").map((s) => s.trim()).filter(Boolean)) {
        expect(one, one).not.toMatch(/^(\.card|section\.card|article\.card|details\.card|\.cs-report|\.sys-group|\.page|\.content|\.app|\.cs|\.state|\.skeleton)(:|$)/);
        expect(one, one).not.toMatch(/\b(tr|td|th)\b|\.table|\.badge|\.stat|\.kpi-value|\.sum-big|\.cs-fig-value|\.num\b|\.w-row|\.list/);
      }
    }
    expect(css).not.toMatch(/will-change|backdrop-filter|perspective|contain:/);
  });
  it("gives touch screens press feedback and keeps hover effects to devices that hover", () => {
    expect(css).toContain("@media (hover: none)");
    const outside = css.replace(/@media \(hover: hover\)[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
    expect(outside).not.toMatch(/:hover/);
  });
});
