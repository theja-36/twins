import { Activity, Bot, Cpu, BriefcaseBusiness, ChartNoAxesCombined, Gauge, Landmark, Layers, LayoutDashboard, ListOrdered, Plug, Radar, Scale, Settings2, ShieldCheck, SquareCheckBig, Users } from "lucide-react";
import type { DestIcon } from "./nav";
/** One icon per destination (decorative: the label always names it). Shown in the phone menu and the command palette; the top bar is text only. */
export const ICON: Record<DestIcon, typeof Gauge> = { today: LayoutDashboard, signals: SquareCheckBig, trades: BriefcaseBusiness, results: ChartNoAxesCombined, account: Settings2, brokers: Landmark, orders: ListOrdered, dashboard: Gauge, live: Cpu, review: Layers, traders: Users, rules: Scale, connections: Plug, market: Radar, research: Activity, ai: Bot, system: ShieldCheck };
