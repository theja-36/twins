/**
 * Terminal screens by registered path (final rebuild). Each rebuilt area maps its own path and the paths it absorbs (src/terminal/nav.ts) to one component, which opens
 * on the matching tab. A path not mapped here renders its classic screen inside the terminal frame until it is rebuilt.
 */
import type { ComponentType } from "react";
import type { PublicUser } from "@twins/api-contracts";

export type TerminalScreen = ComponentType<{ user: PublicUser; path: string }>;
const SCREENS: Record<string, TerminalScreen> = {};
export function terminalScreen(path: string): TerminalScreen | null { return SCREENS[path] ?? null; }
export function registerTerminalScreens(map: Record<string, TerminalScreen>): void { Object.assign(SCREENS, map); }
