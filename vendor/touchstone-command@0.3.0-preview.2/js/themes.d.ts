// Touchstone Command Design System — themes v0.3.0-preview.2. Generated; do not edit.

export type ThemeName = "dark" | "light" | "blackout" | "high-contrast";
export type DensityName = "compact" | "standard" | "comfortable";
export declare const THEMES: readonly ThemeName[];
export declare const DENSITIES: readonly DensityName[];
export declare const DEFAULT_THEME: 'dark';
export declare const DEFAULT_DENSITY: 'standard';
export declare const themes: Readonly<Record<ThemeName, { name: string; colorScheme: 'light' | 'dark'; description: string; values: Readonly<Record<string, unknown>> }>>;
export declare const densities: Readonly<Record<DensityName, { description: string; values: Readonly<Record<string, string>> }>>;
export declare function setTheme(name: ThemeName, el?: HTMLElement): void;
export declare function setDensity(name: DensityName, el?: HTMLElement): void;
export declare const version: string;
