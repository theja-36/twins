/**
 * Line icons (design system v5): Lucide (lucide-react 1.33.0, ISC licence, tree-shaken per icon) behind the project's own small vocabulary, so screens keep naming icons by meaning
 * ("pulse", "wallet") and the set can change in one place. Decorative only: always aria-hidden; the text beside an icon carries the meaning. Size and stroke come from the stylesheet.
 */
import type { LucideIcon } from "lucide-react";
import {
  Activity, ArrowRight, Bell, Blocks, BookOpen, ChartCandlestick, ChartColumn, ChartLine, ChartPie, Check, CircleCheck, Clock, Compass, Cpu, Crosshair, Database, FileClock, FileText, FlaskConical,
  Funnel, Gauge, Globe, History, House, KeyRound, Layers, LifeBuoy, Lightbulb, ListOrdered, LogOut, Maximize2, Menu, Moon, Newspaper, PanelLeftClose, Plug, RefreshCw, Search, Send, Settings,
  ShieldCheck, ShoppingBag, SlidersHorizontal, Sun, Table, Ticket, TrendingUp, TriangleAlert, User, Users, Wallet, X,
  // v10 reference layer (Phase 4)
  ArrowDownRight, ArrowLeft, ArrowUpDown, ArrowUpRight, Brain, Building2, Calendar, ChevronLeft, ChevronRight, CircleX, Coins, Download, Eye, Gavel, Hash, Hourglass, Inbox, Info, Landmark, Link2, List, Lock, Mail, Radio, Scale, Server,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  // workspace-level keys (the registry's own vocabulary; the phone bar and the fallback)
  desk: House, decide: CircleCheck, understand: Compass, control: SlidersHorizontal, review: ChartLine, operate: Settings, bell: Bell, queue: ListOrdered, audit: FileClock, source: Database,
  // chrome
  sun: Sun, moon: Moon, menu: Menu, close: X, collapse: PanelLeftClose, user: User, logout: LogOut, refresh: RefreshCw, expand: Maximize2, arrow: ArrowRight,
  // destinations and figures
  target: Crosshair, search: Search, book: BookOpen, pulse: Activity, plug: Plug, bulb: Lightbulb, flask: FlaskConical, shield: ShieldCheck, ticket: Ticket, pie: ChartPie, history: History,
  bars: ChartColumn, blocks: Blocks, gauge: Gauge, users: Users, layers: Layers, news: Newspaper, chip: Cpu, lifebuoy: LifeBuoy, bag: ShoppingBag, table: Table, candles: ChartCandlestick,
  wallet: Wallet, trend: TrendingUp, clock: Clock, doc: FileText, check: Check, alert: TriangleAlert, filter: Funnel, globe: Globe, send: Send, key: KeyRound,
  // v10 reference layer (Phase 4): status pills, section heads, pager and filter rows
  info: Info, calendar: Calendar, xcircle: CircleX, okcircle: CircleCheck, back: ArrowLeft, prev: ChevronLeft, next: ChevronRight, coins: Coins, brain: Brain, scale: Scale, list: List, eye: Eye,
  link: Link2, up: ArrowUpRight, down: ArrowDownRight, sort: ArrowUpDown, download: Download, mail: Mail, lock: Lock, server: Server, gavel: Gavel, hash: Hash, hourglass: Hourglass, inbox: Inbox,
  building: Building2, bank: Landmark, radio: Radio,
};
/** One icon per destination. A path with no entry keeps its workspace icon, so a new screen is never without one. */
const BY_PATH: Record<string, string> = {
  "/": "desk", "/signals": "pulse", "/approvals": "decide", "/opportunities": "target", "/research": "search", "/strategies": "book", "/market": "trend", "/providers": "plug", "/insights": "layers", "/quant": "flask", "/settings": "operate", "/channels": "send",
  "/capital-risk": "shield", "/paper": "candles", "/portfolio": "pie", "/decisions": "history", "/performance": "bars", "/integrations": "blocks", "/alerts": "bell", "/account": "user",
  "/admin/system": "gauge", "/admin/users": "key", "/admin/alerts": "bell", "/admin/operations": "pulse", "/admin/observability": "queue", "/admin/traders": "users", "/admin/distribution": "send", "/admin/audit": "audit", "/admin/data-sources": "source",
  "/admin/news-approvals": "news", "/admin/ai": "chip", "/admin/experts": "lifebuoy", "/admin/marketplace": "bag", "/admin/datasets": "table",
};
export const iconFor = (path: string, fallback: string): string => BY_PATH[path] ?? fallback;
/** An unknown name still renders a decorative icon (the compass), so a new screen is never without one. */
export function Icon({ name }: { name: string }) { const C = ICONS[name] ?? Compass; return <C aria-hidden="true" focusable="false" />; }
