export type MouseButton = "left" | "right" | "middle";
export type CustomShape = "heart" | "snowflake" | "diamond" | "text" | "image";
export type TrailShape = "glow" | "petal" | "ribbon" | "spark" | "circuit" | "rune" | CustomShape;
export type ClickShape = "ripple" | "star" | "firefly" | "shard" | "hex" | "magic" | CustomShape;
export type EffectShape = TrailShape | ClickShape;

export type CursorRole =
  | "arrow"
  | "help"
  | "appStarting"
  | "wait"
  | "crosshair"
  | "text"
  | "handwriting"
  | "unavailable"
  | "sizeVertical"
  | "sizeHorizontal"
  | "sizeDiagonalNwSe"
  | "sizeDiagonalNeSw"
  | "move"
  | "upArrow"
  | "link";

export type CursorMode = "scheme" | "custom";

export interface CursorCustomScheme {
  id: string;
  name: string;
  rootDirectory: string;
  disabledRoles: CursorRole[];
  selections: Partial<Record<CursorRole, string>>;
}

export interface CursorConfig {
  enabled: boolean;
  rootDirectory: string;
  mode: CursorMode;
  activeSetId: string;
  activeCustomSchemeId: string;
  customSchemes: CursorCustomScheme[];
  disabledRoles: CursorRole[];
  selections: Partial<Record<CursorRole, string>>;
}

export interface CursorAsset {
  id: string;
  setId: string;
  name: string;
  role: CursorRole | null;
  matchScore: number;
  animated: boolean;
  preview: string;
}

export interface CursorAssetPreview {
  id: string;
  preview: string;
}

export interface CursorSet {
  id: string;
  name: string;
  assets: CursorAsset[];
}

export interface CursorLibrary {
  rootDirectory: string;
  defaultRootDirectory: string;
  isCustom: boolean;
  supportsSystemCursors: boolean;
  sets: CursorSet[];
}

export interface CursorImportResult {
  setId: string;
  assetCount: number;
  library: CursorLibrary;
}

export interface SoundClip {
  file: string;
  startMs: number;
  endMs: number;
  volume: number;
}

export interface KeyboardSoundScheme {
  id: string;
  name: string;
  defaultClip: SoundClip;
  keyClips: Record<string, SoundClip>;
}

export interface KeyboardSoundConfig {
  enabled: boolean;
  volume: number;
  activeSchemeId: string;
  schemes: KeyboardSoundScheme[];
}

export interface SoundConfig {
  enabled: boolean;
  rootDirectory: string;
  volume: number;
  doubleClickInterval: number;
  single: SoundClip;
  double: SoundClip;
  right: SoundClip;
  middle: SoundClip;
  keyboard: KeyboardSoundConfig;
}

export interface SoundFile {
  file: string;
  name: string;
  size: number;
}

export interface SoundLibrary {
  rootDirectory: string;
  defaultRootDirectory: string;
  isCustom: boolean;
  files: SoundFile[];
}

export interface SoundImportResult {
  file: string;
  library: SoundLibrary;
}

export interface ParticleCustomization {
  customText: string;
  customImage: string;
  originalColor: boolean;
  sizeJitter: number;
  gravity: number;
  wander: number;
  fadePower: number;
}

export interface TrailPreset extends ParticleCustomization {
  id: string;
  name: string;
  shape: TrailShape;
  width: number;
  lifetime: number;
  glow: number;
  spacing: number;
  startColor: string;
  endColor: string;
  spreadSpeed: number;
  rotationSpeed: number;
  followMovement: boolean;
}

export interface ClickPreset extends ParticleCustomization {
  id: string;
  name: string;
  shape: ClickShape;
  radius: number;
  duration: number;
  glow: number;
  count: number;
  color: string;
  endColor: string;
  left: boolean;
  right: boolean;
  middle: boolean;
  singleImage: boolean;
  singleImageRotationSpeed: number;
}

export interface AppConfig {
  masterEnabled: boolean;
  trailEnabled: boolean;
  clickEnabled: boolean;
  fps: number;
  activeTrailId: string;
  activeClickId: string;
  launchAtStartup: boolean;
  silentStart: boolean;
  trails: TrailPreset[];
  clicks: ClickPreset[];
  cursor: CursorConfig;
  sound: SoundConfig;
}

export interface InputFrame {
  x: number;
  y: number;
  clicks: Array<{ x: number; y: number; button: MouseButton }>;
}

export interface KeyboardInputEvent {
  code: string;
}

export interface ScreenBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const isTauri = "__TAURI_INTERNALS__" in window;

export function activeTrail(config: AppConfig): TrailPreset {
  return config.trails.find((item) => item.id === config.activeTrailId) ?? config.trails[0];
}

export function activeClick(config: AppConfig): ClickPreset {
  return config.clicks.find((item) => item.id === config.activeClickId) ?? config.clicks[0];
}
