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
  denoise: boolean;
  normalize: boolean;
  duck: boolean;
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
export const duration = (d: Doc) =>
  d.clips.reduce((length, clip) => Math.max(length, end(clip)), d.minimumDuration ?? 0);
export function clock(s: number, ms = true) {
  const t = Math.floor((Math.max(0, s) * 1000) / RATE);
  return (
    [Math.floor(t / 60000), Math.floor(t / 1000) % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":") + (ms ? "." + String(t % 1000).padStart(3, "0") : "")
  );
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
    throw Error(
      typeof e.detail === "string" ? e.detail : "请求失败 HTTP " + res.status,
    );
  }
  return res.json();
}
export const sec = (n: number) => Number((n / RATE).toFixed(5));
