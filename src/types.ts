export const RATE = 48000;
export interface Track {
  role: string;
  id: string;
  name: string;
  color: string;
  muted: boolean;
  solo: boolean;
  gain: number;
  pan: number;
}
export interface Credit {
  provider: string;
  creator: string;
  license: string;
  source: string;
  licenseUrl: string;
  variant: string;
}
export interface Asset {
  id: string;
  name: string;
  path: string;
  samples: number;
  size: number;
  audio: boolean;
  video: boolean;
  format: string;
  attribution: Credit;
}
export type AsmrPresetId =
  | "whisper"
  | "tapping"
  | "satisfying"
  | "brushing"
  | "sleep"
  | "binaural"
  | "custom";

export type AsmrTagCategory =
  | "whisper"
  | "tapping"
  | "brushing"
  | "silence"
  | "anomaly"
  | "loopable";

export interface AsmrSpatial {
  enabled: boolean;
  azimuth: number;
  distance: number;
}

export interface AsmrConfig {
  enabled: boolean;
  preset: AsmrPresetId;
  denoiseDb: number;
  highpassHz: number;
  compressionRatio: number;
  truePeakDb: number;
  targetLufs: number;
  crossfadeMs: number;
  protectBinaural: boolean;
  preserveSilence: boolean;
  preserveTransients: boolean;
  spatial?: AsmrSpatial;
}

export interface AsmrTag {
  id: string;
  category: AsmrTagCategory;
  start: number;
  end: number;
  timelineStart?: number;
  timelineEnd?: number;
  confidence: number;
  needsReview?: boolean;
  label: string;
  note: string;
}

export interface AsmrPreset {
  id: Exclude<AsmrPresetId, "custom">;
  name: string;
  shortName: string;
  tag: string;
  summary: string;
  highlights: string[];
  config: AsmrConfig;
}

export interface AsmrCheck {
  id: string;
  title: string;
  status: "pass" | "warn" | "fail";
  value: string;
  detail: string;
  suggestion: string;
}

export interface AsmrAnalysis {
  project: string;
  revision: number;
  clipId: string;
  clipName: string;
  mode: "raw" | "processed";
  metrics: {
    sampleRate: number;
    analysisSampleRate: number;
    channels: number;
    durationSec: number;
    rmsDb: number;
    lufs: number;
    shortTermMaxDb: number;
    truePeakDb: number;
    noiseFloorDb: number;
    dynamicRangeDb: number;
    stereoCorrelation: number;
    channelBalanceDb: number;
    lowRumbleRatioDb: number;
  };
  markers: AsmrTag[];
  summary: Record<AsmrTagCategory, number>;
  quality: {
    status: "pass" | "warn" | "fail";
    score: number;
    recommendedPreset: Exclude<AsmrPresetId, "custom">;
    recommendedReason: string;
    checks: AsmrCheck[];
  };
  disclaimer: string;
}

export interface AsmrLoopResult {
  asset: Asset;
  repeats: number;
  crossfadeMs: number;
  durationSec: number;
  samples: number;
  seamCheck: {
    passed: boolean;
    maxJumpDb: number;
    rmsDeltaDb: number;
    seams: number;
  };
  document?: Doc;
  revision?: number;
}

export interface Clip {
  id: string;
  name: string;
  track: string;
  asset: string;
  start: number;
  sourceIn: number;
  sourceOut: number;
  gain: number;
  pan: number;
  fadeIn: number;
  fadeOut: number;
  envelope?: [number, number, number, number];
  denoise: boolean;
  normalize: boolean;
  duck: boolean;
  asmr?: AsmrConfig;
  asmrTags?: AsmrTag[];
}
export interface Doc {
  id: string;
  minimumDuration?: number;
  name: string;
  revision: number;
  tracks: Track[];
  clips: Clip[];
  assets: Record<string, Asset>;
  canUndo: boolean;
  canRedo: boolean;
  lastEdit: string;
}
export interface Settings {
  whisper: string;
  whisperReady: boolean;
  freesound: boolean;
  oauth: boolean;
  home: string;
}
export type Op = Record<string, unknown>;
export const end = (c: Clip) => c.start + c.sourceOut - c.sourceIn;
export function effectiveClipFades(c: Clip): {
  fadeIn: number;
  fadeOut: number;
} {
  const clipDur = Math.max(0, c.sourceOut - c.sourceIn);
  if (!c.envelope) {
    return {
      fadeIn: Math.min(clipDur, Math.max(0, c.fadeIn)),
      fadeOut: Math.min(clipDur, Math.max(0, c.fadeOut)),
    };
  }
  const [first, last, fi, fo] = c.envelope;
  const fadeInEnd = first + Math.max(0, fi);
  const fadeOutStart = last - Math.max(0, fo);
  const effIn =
    fi > 0 && c.sourceIn < fadeInEnd
      ? Math.max(0, Math.min(c.sourceOut, fadeInEnd) - c.sourceIn)
      : 0;
  const effOut =
    fo > 0 && c.sourceOut > fadeOutStart
      ? Math.max(0, c.sourceOut - Math.max(c.sourceIn, fadeOutStart))
      : 0;
  return {
    fadeIn: Math.min(clipDur, Math.round(effIn)),
    fadeOut: Math.min(clipDur, Math.round(effOut)),
  };
}
export function clampFadesToDuration(
  fadeIn: number,
  fadeOut: number,
  dur: number,
): { fadeIn: number; fadeOut: number } {
  const d = Math.max(0, Math.round(dur));
  const fi = Math.max(0, Math.round(fadeIn));
  const fo = Math.max(0, Math.round(fadeOut));
  if (fi + fo <= d) return { fadeIn: fi, fadeOut: fo };
  if (d <= 0) return { fadeIn: 0, fadeOut: 0 };
  const total = fi + fo;
  const nextIn = Math.floor((fi * d) / total);
  const nextOut = Math.min(fo, d - nextIn);
  return { fadeIn: nextIn, fadeOut: nextOut };
}
export function formatAssetDuration(samples: number): string {
  const s = Math.max(0, samples) / RATE;
  if (s < 10) return `${s.toFixed(1)}s`;
  return clock(samples, false);
}
export const duration = (d: Doc) =>
  d.clips.reduce(
    (length, clip) => Math.max(length, end(clip)),
    d.minimumDuration ?? 0,
  );
export function isTrackAudible(track: Track, tracks: Track[]): boolean {
  const hasSolo = tracks.some((t) => t.solo);
  return !track.muted && (!hasSolo || track.solo);
}
export function clock(s: number, ms = true) {
  const t = Math.floor((Math.max(0, s) * 1000) / RATE);
  return (
    [Math.floor(t / 60000), Math.floor(t / 1000) % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":") + (ms ? "." + String(t % 1000).padStart(3, "0") : "")
  );
}
export function formatTimecode(samples: number): string {
  const ms = Math.round((Math.max(0, samples) * 1000) / RATE);
  const mins = Math.floor(ms / 60000);
  const secs = Math.floor(ms / 1000) % 60;
  const rem = ms % 1000;
  return (
    String(mins).padStart(2, "0") +
    ":" +
    String(secs).padStart(2, "0") +
    "." +
    String(rem).padStart(3, "0")
  );
}
export function formatSec3(samples: number): string {
  const s = Math.max(0, samples) / RATE;
  return String(Number(s.toFixed(3)));
}
export function parseTimeToSamples(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  if (text.includes(":")) {
    const parts = text.split(":");
    if (parts.length < 2 || parts.length > 3) return null;
    const nums = parts.map((p) => Number(p));
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
    const seconds =
      parts.length === 3
        ? nums[0] * 3600 + nums[1] * 60 + nums[2]
        : nums[0] * 60 + nums[1];
    return Math.round(seconds * RATE);
  }
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * RATE);
}
export class ApiError extends Error {
  status: number;
  currentRevision?: number;
  constructor(message: string, status: number, currentRevision?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.currentRevision = currentRevision;
  }
}
export async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(
    url,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    const revHeader = res.headers.get("X-Studio-Revision");
    const parsedRev =
      revHeader !== null && /^\d+$/.test(revHeader)
        ? Number(revHeader)
        : undefined;
    throw new ApiError(
      typeof e.detail === "string" ? e.detail : "请求失败 HTTP " + res.status,
      res.status,
      parsedRev,
    );
  }
  return res.json();
}
export const sec = (n: number) => Number((n / RATE).toFixed(3));
