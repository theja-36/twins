/**
 * TWINS line art (7 Dec 2026, owner request: premium, minimal motion and animated line illustrations on top of the existing interface).
 * One small system, drawn by hand for TWINS (no library, no external asset):
 *  - every illustration is a 120 x 56 inline SVG built from <AnimatedLineArt> (the loading mark is 56 x 24); it is decoration only: aria-hidden, not focusable, no text, no pointer events;
 *  - colour and motion live in src/design/motion.css (the CSP allows no inline style and no <style> element; no SMIL either, so "reduce motion" stops everything).
 *    Strokes use the --art-* tokens: BLUE draws; GREEN and RED appear only through `tone` / `trend`, which a screen passes from a real state it already has
 *    (connected or expired, a profit or a loss). Without a state an illustration is blue and neutral;
 *  - a drawn path carries pathLength="1", so one rule draws any path (stroke-dashoffset 1 -> 0). The DRAWN state is the base style: with animations off every
 *    illustration is complete; with them on it draws once on entrance. Only `live` (a real "something is happening" state) makes one part loop gently.
 * Class vocabulary (motion.css): a-draw / a-fade / a-pop / a-grow = how a part enters; t1..t12 = its delay step; k0 = scaffolding, k2 = soft blue, kf = soft fill,
 * kd = solid dot, kt / ktd = the part that takes the tone (koff = a light that is out); l-ring / l-wave / l-flow = the parts that may loop while `live`.
 */
import type { ReactNode } from "react";

/** A real state behind an illustration: ok = connected / approved / allowed, bad = failed / expired / halted, off = nothing connected yet. */
export type ArtTone = "ok" | "bad" | "off";
/** The sign of a real result: up = profit, down = loss, flat = none or not known. */
export type ArtTrend = "up" | "down" | "flat";
export interface ArtProps { className?: string }

const join = (...xs: Array<string | false | null | undefined>): string => xs.filter(Boolean).join(" ");

/** The frame every illustration shares. `live` turns on the one gentle loop an illustration may have; `tone` colours its state mark. */
export function AnimatedLineArt({ name, children, className, tone, trend, live, viewBox = "0 0 120 56", width = 120, height = 56 }: ArtProps & { name: string; children: ReactNode; tone?: ArtTone; trend?: ArtTrend; live?: boolean; viewBox?: string; width?: number; height?: number }) {
  return (
    <svg className={join("art", className)} data-art={name} data-tone={tone} data-trend={trend} data-live={live ? "" : undefined} viewBox={viewBox} width={width} height={height} fill="none" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

/** One candlestick: a wick and a body. `solid` gives the body a soft fill (a closing-lower bar, said without red or green). */
function Candle({ x, top, bottom, y, h, t, solid }: { x: number; top: number; bottom: number; y: number; h: number; t: string; solid?: boolean }) {
  return (
    <>
      <path className={`k2 a-draw ${t}`} pathLength={1} d={`M${x} ${top}V${y}M${x} ${y + h}V${bottom}`} />
      <rect className={join("k2 a-draw", t, solid && "kf")} pathLength={1} x={x - 3} y={y} width={6} height={h} rx={1} />
    </>
  );
}

/** Dashboard: a market trend line drawn over a few candlesticks, with a small rising set of bars (growth). While `live` (something of the trader's is live) the last point breathes. */
export function TradingChartArt({ className, live }: ArtProps & { live?: boolean }) {
  return (
    <AnimatedLineArt name="trading-chart" className={className} live={live}>
      <path className="k0 a-draw" pathLength={1} d="M4 50H116" />
      <Candle x={14} top={30} bottom={46} y={34} h={8} t="t1" />
      <Candle x={28} top={25} bottom={42} y={29} h={8} t="t2" solid />
      <Candle x={42} top={29} bottom={45} y={33} h={8} t="t3" />
      <Candle x={56} top={20} bottom={38} y={24} h={9} t="t4" />
      <Candle x={70} top={14} bottom={32} y={18} h={9} t="t5" solid />
      <rect className="k2 kf a-grow t7" x={95} y={40} width={5} height={10} rx={1} />
      <rect className="k2 kf a-grow t8" x={102} y={33} width={5} height={17} rx={1} />
      <rect className="k2 kf a-grow t9" x={109} y={26} width={5} height={24} rx={1} />
      <path className="a-draw d-l t3" pathLength={1} d="M6 44C16 42 20 36 30 35S46 36 54 28S68 14 86 11" />
      <circle className="l-ring" cx={86} cy={11} r={2.6} />
      <circle className="kd a-pop t12" cx={86} cy={11} r={2.6} />
    </AnimatedLineArt>
  );
}

/** Signals: a beacon sending waves from the market (left) to a signal card with its notification dot (right). While `live` (signals are waiting) the waves and the dot pulse. */
export function SignalArt({ className, live }: ArtProps & { live?: boolean }) {
  return (
    <AnimatedLineArt name="signal" className={className} live={live}>
      <Candle x={12} top={22} bottom={40} y={26} h={9} t="t1" />
      <Candle x={24} top={15} bottom={33} y={19} h={9} t="t2" solid />
      <path className="a-draw t2" pathLength={1} d="M60 31.5V46M54 46H66" />
      <circle className="kd a-pop t3" cx={60} cy={28} r={3} />
      <path className="a-draw l-wave w1 t4" pathLength={1} d="M66.4 21.6A9 9 0 0 1 66.4 34.4" />
      <path className="a-draw l-wave w1 t4" pathLength={1} d="M53.6 21.6A9 9 0 0 0 53.6 34.4" />
      <path className="k2 a-draw l-wave w2 t5" pathLength={1} d="M71.3 16.7A16 16 0 0 1 71.3 39.3" />
      <path className="k2 a-draw l-wave w2 t5" pathLength={1} d="M48.7 16.7A16 16 0 0 0 48.7 39.3" />
      <path className="k2 a-draw l-wave w3 t6" pathLength={1} d="M76.3 11.7A23 23 0 0 1 76.3 44.3" />
      <path className="k2 a-draw l-wave w3 t6" pathLength={1} d="M43.7 11.7A23 23 0 0 0 43.7 44.3" />
      <rect className="a-draw t7" pathLength={1} x={89} y={17} width={22} height={22} rx={3} />
      <path className="k2 a-draw t8" pathLength={1} d="M94 25H106M94 30.5H102" />
      <circle className="l-ring" cx={111} cy={17} r={3} />
      <circle className="kd a-pop t10" cx={111} cy={17} r={3} />
    </AnimatedLineArt>
  );
}

/** Positions: candlesticks, a position held as a card on its stack, and a confirmation tick (blue unless a real state gives it a tone). */
export function PortfolioArt({ className, tone }: ArtProps & { tone?: ArtTone }) {
  return (
    <AnimatedLineArt name="portfolio" className={className} tone={tone}>
      <Candle x={12} top={24} bottom={44} y={29} h={10} t="t1" />
      <Candle x={24} top={16} bottom={38} y={21} h={10} t="t2" solid />
      <Candle x={36} top={21} bottom={41} y={26} h={9} t="t3" />
      <path className="k2 a-draw t4" pathLength={1} d="M45 31H52" />
      <path className="k2 a-draw t4" pathLength={1} d="M62 18V15a3 3 0 0 1 3-3h26a3 3 0 0 1 3 3v20a3 3 0 0 1-3 3h-3" />
      <rect className="a-draw t5" pathLength={1} x={56} y={18} width={32} height={26} rx={3} />
      <path className="a-draw t6" pathLength={1} d="M61 25H72" />
      <path className="k2 a-draw t7" pathLength={1} d="M61 31H83M61 37H76" />
      <path className="k2 a-draw t8" pathLength={1} d="M94 31H99" />
      <circle className="kt a-draw t9" pathLength={1} cx={107} cy={31} r={8} />
      <path className="kt a-draw d-s t11" pathLength={1} d="M103.2 31.2l2.7 2.8 4.9-5.6" />
    </AnimatedLineArt>
  );
}

/** Results: a blue graph around its zero line; the last move rises in green for a real profit, falls in red for a real loss, and stays blue and level when there is no result. */
export function ProfitLossArt({ className, trend: given }: ArtProps & { trend?: ArtTrend }) {
  const trend: ArtTrend = given ?? "flat";
  return (
    <AnimatedLineArt name="profit-loss" className={className} trend={trend} tone={trend === "up" ? "ok" : trend === "down" ? "bad" : undefined}>
      <path className="k0 a-draw" pathLength={1} d="M8 6V50H114" />
      <path className="k0 a-fade t2" strokeDasharray="2 3" d="M8 30H114" />
      <path className="a-draw d-l t2" pathLength={1} d="M10 36L22 30 32 34 44 23 56 31 68 25 78 29" />
      {trend === "up" && <><path className="kt a-draw t9" pathLength={1} d="M78 29L90 19 104 9" /><path className="kt a-draw d-s t12" pathLength={1} d="M97.5 9H104V15.5" /></>}
      {trend === "down" && <><path className="kt a-draw t9" pathLength={1} d="M78 29L90 38 104 47" /><path className="kt a-draw d-s t12" pathLength={1} d="M97.5 47H104V40.5" /></>}
      {trend === "flat" && <><path className="a-draw t9" pathLength={1} d="M78 29L90 27 104 26" /><circle className="kd a-pop t12" cx={104} cy={26} r={2.4} /></>}
    </AnimatedLineArt>
  );
}

/** Decision history: two inputs flow into a document, the document is verified (the check), and the decision moves on. */
export function DecisionArt({ className, tone }: ArtProps & { tone?: ArtTone }) {
  return (
    <AnimatedLineArt name="decision" className={className} tone={tone}>
      <circle className="k2 a-draw t1" pathLength={1} cx={9} cy={17} r={3} />
      <circle className="k2 a-draw t1" pathLength={1} cx={9} cy={39} r={3} />
      <path className="k2 a-draw t2" pathLength={1} d="M12 17C22 17 20 28 30 28" />
      <path className="k2 a-draw t2" pathLength={1} d="M12 39C22 39 20 28 30 28" />
      <path className="k2 a-draw d-s t3" pathLength={1} d="M30 28H36M33 25l3 3-3 3" />
      <path className="a-draw d-l t4" pathLength={1} d="M70 34V16L61 7H42V49H58" />
      <path className="a-draw d-s t6" pathLength={1} d="M61 7V16H70" />
      <path className="k2 a-draw t7" pathLength={1} d="M48 22H62M48 28H64M48 34H58" />
      <circle className="kt a-draw t9" pathLength={1} cx={69} cy={43} r={8} />
      <path className="kt a-draw d-s t11" pathLength={1} d="M65.2 43.2l2.7 2.8 4.9-5.6" />
      <path className="k2 a-draw d-s t10" pathLength={1} d="M80 43H92M89 40l3 3-3 3" />
      <rect className="a-draw t11" pathLength={1} x={96} y={36} width={16} height={14} rx={4} />
      <circle className="kd a-pop t12" cx={104} cy={43} r={1.7} />
    </AnimatedLineArt>
  );
}

/** Capital & risk: a stack of capital, the shield that guards it, and positions held under a limit line. The mark in the shield takes the tone (a cross when trading is halted). */
export function RiskShieldArt({ className, tone }: ArtProps & { tone?: ArtTone }) {
  return (
    <AnimatedLineArt name="risk-shield" className={className} tone={tone}>
      <ellipse className="a-draw t1" pathLength={1} cx={20} cy={24} rx={11} ry={4} />
      <path className="a-draw t2" pathLength={1} d="M9 24V40M31 24V40" />
      <path className="k2 a-draw t3" pathLength={1} d="M9 32A11 4 0 0 0 31 32" />
      <path className="a-draw t3" pathLength={1} d="M9 40A11 4 0 0 0 31 40" />
      <path className="k2 a-draw d-s t4" pathLength={1} d="M34 30H40" />
      <path className="kf a-draw d-l t4" pathLength={1} d="M60 5L78 11V26C78 37.5 70.5 45.5 60 50C49.5 45.5 42 37.5 42 26V11Z" />
      {tone === "bad"
        ? <path className="kt a-draw d-s t10" pathLength={1} d="M54 21L66 33M66 21L54 33" />
        : <path className="kt a-draw d-s t10" pathLength={1} d="M51.5 27.5l6 6 11-12.5" />}
      <path className="k2 a-draw d-s t6" pathLength={1} d="M80 30H86" />
      <path className="k0 a-draw t6" pathLength={1} d="M88 48H116" />
      <rect className="k2 kf a-grow t7" x={91} y={36} width={5} height={12} rx={1} />
      <rect className="k2 kf a-grow t8" x={99} y={30} width={5} height={18} rx={1} />
      <rect className="k2 kf a-grow t9" x={107} y={24} width={5} height={24} rx={1} />
      <path className="k0 a-fade t10" strokeDasharray="2 3" d="M88 18H116" />
    </AnimatedLineArt>
  );
}

/**
 * Broker & live: a trading terminal on the left, the broker on the right and the link between them. Without a tone the link is simply drawn in blue (no claim is made).
 * ok = a verified broker session today (a green dot, and the link flows gently); bad = a failed or expired connection (the link is broken by a red cross);
 * off = nothing connected yet (a gap and a hollow dot).
 */
export function BrokerConnectionArt({ className, tone }: ArtProps & { tone?: ArtTone }) {
  const linked = tone === undefined || tone === "ok";
  return (
    <AnimatedLineArt name="broker-connection" className={className} tone={tone} live={tone === "ok"}>
      <rect className="a-draw t1" pathLength={1} x={6} y={9} width={38} height={27} rx={3} />
      <path className="a-draw t2" pathLength={1} d="M25 36V43M17 43H33" />
      <path className="k2 a-draw d-l t3" pathLength={1} d="M12 28L18 22 24 26 31 16 38 20" />
      <path className="a-draw t5" pathLength={1} d="M82 21L98 10L114 21Z" />
      <path className="k2 a-draw t6" pathLength={1} d="M88 25V37M98 25V37M108 25V37" />
      <path className="a-draw t7" pathLength={1} d="M83 41H113" />
      {linked ? <path className="k2 a-draw d-s t8" pathLength={1} d="M48 23H78" /> : <path className="k2 a-draw d-s t8" pathLength={1} d="M48 23H57M69 23H78" />}
      {tone === "ok" && <><path className="l-flow" pathLength={1} d="M48 23H78" /><circle className="l-ring kt" cx={63} cy={23} r={3.2} /></>}
      {linked && <circle className="ktd a-pop t11" cx={63} cy={23} r={3.2} />}
      {tone === "bad" && <path className="kt a-draw d-s t10" pathLength={1} d="M60 20L66 26M66 20L60 26" />}
      {tone === "off" && <circle className="k0 a-draw d-s t10" pathLength={1} cx={63} cy={23} r={3} />}
    </AnimatedLineArt>
  );
}

/**
 * Data connections: a database, a hub node and three servers with their status lights, joined by data lines. Without a tone everything is simply drawn in blue.
 * ok = data is arriving (green lights, the feed line flows gently); bad = a connection failed or expired (the feed line is broken by a red cross, one red light);
 * off = not connected (a gap in the feed line, hollow lights).
 */
export function DataFlowArt({ className, tone }: ArtProps & { tone?: ArtTone }) {
  const linked = tone === undefined || tone === "ok", rest = tone === "bad" ? "koff" : "ktd";
  return (
    <AnimatedLineArt name="data-flow" className={className} tone={tone} live={tone === "ok"}>
      <ellipse className="a-draw t1" pathLength={1} cx={17} cy={13} rx={10} ry={4} />
      <path className="a-draw t2" pathLength={1} d="M7 13V41M27 13V41" />
      <path className="k2 a-draw t3" pathLength={1} d="M7 22.3A10 4 0 0 0 27 22.3M7 31.6A10 4 0 0 0 27 31.6" />
      <path className="a-draw t3" pathLength={1} d="M7 41A10 4 0 0 0 27 41" />
      {linked ? <path className="k2 a-draw d-s t4" pathLength={1} d="M30 27H54" /> : <path className="k2 a-draw d-s t4" pathLength={1} d="M30 27H37M47 27H54" />}
      {tone === "ok" && <path className="l-flow" pathLength={1} d="M30 27H54" />}
      {tone === "bad" && <path className="kt a-draw d-s t10" pathLength={1} d="M39.5 24.5l5 5M44.5 24.5l-5 5" />}
      <circle className="a-draw t5" pathLength={1} cx={60} cy={27} r={5.5} />
      <circle className="kd a-pop t7" cx={60} cy={27} r={1.8} />
      <path className="k2 a-draw t6" pathLength={1} d="M65 24.5C74 19 80 14.5 92 14.5" />
      <path className="k2 a-draw t6" pathLength={1} d="M65.5 27H92" />
      <path className="k2 a-draw t6" pathLength={1} d="M65 29.5C74 35 80 39.5 92 39.5" />
      <rect className="a-draw t7" pathLength={1} x={92} y={9} width={22} height={11} rx={2.5} />
      <rect className="a-draw t8" pathLength={1} x={92} y={21.5} width={22} height={11} rx={2.5} />
      <rect className="a-draw t9" pathLength={1} x={92} y={34} width={22} height={11} rx={2.5} />
      <path className="k2 a-draw d-s t10" pathLength={1} d="M103 14.5H110M103 27H110M103 39.5H110" />
      <circle className="ktd a-pop t10" cx={97} cy={14.5} r={1.7} />
      <circle className={`${rest} a-pop t11`} cx={97} cy={27} r={1.7} />
      <circle className={`${rest} a-pop t12`} cx={97} cy={39.5} r={1.7} />
    </AnimatedLineArt>
  );
}

/** Loading: a short trend line that draws once in the free corner of a loading placeholder. */
export function LoadingArt({ className }: ArtProps) {
  return (
    <AnimatedLineArt name="loading" className={className} viewBox="0 0 56 24" width={56} height={24}>
      <path className="k2 a-draw d-l" pathLength={1} d="M2 20L12 14 20 17 31 8 41 12 53 4" />
      <circle className="kd a-pop t9" cx={53} cy={4} r={1.8} />
    </AnimatedLineArt>
  );
}

/**
 * Places one illustration in the free right-hand part of an existing text block WITHOUT touching its layout. The host element gets the class `art-host`
 * (position: relative only); the slot is absolutely positioned over it and never takes a pointer event. motion.css keeps the first `--art-keep` of the width for the
 * text and lets the illustration wrap out of sight (clipped) when the block is narrower than text + illustration, so it can never sit under words.
 * `fit` names the host's geometry: head = a page header (the default), hero = the dashboard greeting.
 */
export function ArtSlot({ children, fit = "head" }: { children: ReactNode; fit?: "head" | "hero" }) {
  return <span className="art-slot" data-fit={fit} aria-hidden="true">{children}</span>;
}
