import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AudioLines,
  FolderOpen,
  ChevronDown,
  Settings2,
  Download,
  Plus,
  Search,
  Headphones,
  Play,
  Pause,
  Square,
  SkipBack,
  Rewind,
  FastForward,
  Repeat2,
  Layers3,
  Focus,
  Volume2,
  VolumeX,
  Info,
  ListMusic,
  Keyboard,
  X,
  Scissors,
  Copy,
  CopyPlus,
  ClipboardPaste,
  SlidersHorizontal,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Trash2,
  BetweenHorizontalStart,
  Maximize2,
  RotateCcw,
  Sparkles,
  ArrowLeftToLine,
} from "lucide-react";
import {
  Asset,
  Clip,
  Doc,
  Op,
  RATE,
  Settings,
  Track,
  api,
  clock,
  duration,
  effectiveClipFades,
  end,
  formatAssetDuration,
  formatTimecode,
  parseTimeToSamples,
} from "./types";
import { Dialogs } from "./Dialogs";
import { AsmrDialog } from "./AsmrDialog";
import Timeline from "./Timeline";
import { Transport } from "./player";
import { TrackDialog, roles as trackRoles } from "./TrackDialog";
import { Meter } from "./Meter";
import { ModalShell, setMenuReturnFocus } from "./ModalShell";
import {
  ContextMenu,
  ContextMenuEntry,
  ContextMenuState,
} from "./ContextMenu";
import "./studio.css";

function newTrackId() {
  return (
    "trk_" +
    Date.now().toString(36) +
    "_" +
    Math.random().toString(36).slice(2, 6)
  );
}

function adaptiveStep(scale: number): number {
  if (scale <= 512) return Math.round(RATE * 0.05);
  if (scale <= 1024) return Math.round(RATE * 0.1);
  if (scale <= 4096) return Math.round(RATE * 0.25);
  if (scale <= 16384) return Math.round(RATE * 0.5);
  return RATE;
}

function preventBarButtonFocus(e: React.MouseEvent<HTMLElement>) {
  if (e.button !== 0) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest("button")) {
    e.preventDefault();
    if (document.activeElement instanceof HTMLButtonElement) {
      document.activeElement.blur();
    }
  }
}

function App() {
  const [doc, D] = useState<Doc | null>(null);
  const [assets, A] = useState<Asset[]>([]);
  const [settings, Config] = useState<Settings | null>(null);
  const [fatal, Fail] = useState("");
  const [pid, PID] = useState("");
  const [online, Online] = useState(false);
  const [dialog, Modal] = useState("");
  const [selected, Select] = useState("");
  const [multiple, setMultiple] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<Clip[]>([]);
  const [assetKey, AssetKey] = useState("");
  const [filter, Filter] = useState("");
  const [tab, Tab] = useState("全部");
  const [pos, Pos] = useState(0);
  const [state, State] = useState("暂停");
  const [original, Original] = useState(false);
  const [loop, Loop] = useState(false);
  const [loopA, LA] = useState(0);
  const [loopB, LB] = useState(4 * RATE);
  const [range, Range] = useState(false);
  const [rangeError, setRangeError] = useState("");
  const [drawer, Drawer] = useState(
    () => localStorage.getItem("studio-library-open") === "yes",
  );
  const [notice, Notice] = useState("");
  const [trackDialog, TrackModal] = useState<string | null>(null);
  const [gapTrackId, setGapTrackId] = useState<string | null>(null);
  const [gapAt, setGapAt] = useState<number | null>(null);
  const [followPlayhead, setFollowPlayhead] = useState(true);
  const [seekNonce, setSeekNonce] = useState(0);
  const [rate, setRate] = useState<number>(1);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [auditionId, setAuditionId] = useState<string | null>(null);

  const auditionAudio = useRef<HTMLAudioElement | null>(null);
  const transport = useRef(new Transport()).current;
  const live = useRef<Doc | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const timelineScaleRef = useRef(768);

  function toggleLibrary() {
    const next = !drawer;
    Drawer(next);
    localStorage.setItem("studio-library-open", next ? "yes" : "no");
  }

  function stopAudition() {
    const prev = auditionAudio.current;
    auditionAudio.current = null;
    if (prev) {
      prev.onended = null;
      prev.onerror = null;
      prev.pause();
      prev.removeAttribute("src");
      prev.load();
    }
    setAuditionId(null);
  }

  function toggleAudition(a: Asset) {
    if (auditionId === a.id) {
      stopAudition();
      return;
    }
    stopAudition();
    const audio = new Audio("/api/assets/" + a.id + "/media");
    auditionAudio.current = audio;
    setAuditionId(a.id);
    audio.onended = () => {
      if (auditionAudio.current === audio) {
        auditionAudio.current = null;
        setAuditionId(null);
      }
    };
    audio.onerror = () => {
      if (auditionAudio.current !== audio) return;
      auditionAudio.current = null;
      setAuditionId(null);
      note("试听失败：" + a.name);
    };
    void audio.play().catch((err) => {
      if (auditionAudio.current !== audio) return;
      if (
        (err instanceof DOMException && err.name === "AbortError") ||
        (err as { name?: string } | null)?.name === "AbortError"
      ) {
        return;
      }
      auditionAudio.current = null;
      setAuditionId(null);
      note("试听失败：" + String(err));
    });
  }

  useEffect(() => () => stopAudition(), []);

  function choose(ids: string[], lead: string) {
    setMultiple(ids);
    Select(lead);
  }

  const chip = assets.find((a) => a.id === assetKey);
  const clip = doc?.clips.find((c) => c.id === selected);
  const selectedIds =
    doc && clip
      ? multiple.includes(selected)
        ? multiple.filter((id) => doc.clips.some((c) => c.id === id))
        : [selected]
      : [];

  // P2-9: automatically exit "片段原声" when selection is cleared or multi-selected
  useEffect(() => {
    if (original && (!clip || selectedIds.length !== 1)) {
      Original(false);
    }
  }, [original, clip, selectedIds.length]);

  const length = doc ? duration(doc) : 0;
  const bounds: [number, number] | null =
    loop && loopB > loopA && loopA < length
      ? [loopA, Math.min(length, loopB)]
      : null;

  function note(s: string) {
    Notice(s);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => Notice(""), 5200);
  }

  async function refresh() {
    A(await api<Asset[]>("/api/assets"));
  }

  function apply(d: Doc) {
    if (live.current?.id === d.id && live.current.revision > d.revision) return;
    live.current = d;
    D(d);
  }

  function open(d: Doc) {
    transport.stop();
    stopAudition();
    live.current = d;
    D(d);
    PID(d.id);
    localStorage.setItem("studio-project", d.id);
    const projectUrl = new URL(location.href);
    projectUrl.searchParams.set("project", d.id);
    history.replaceState(null, "", projectUrl);
    const lead =
      d.clips.find(
        (c) => d.tracks.find((t) => t.id === c.track)?.role === "dialogue",
      )?.id ??
      d.clips[0]?.id ??
      "";
    choose(lead ? [lead] : [], lead);
    transport.seek(0);
    Loop(false);
    LA(0);
    LB(Math.min(duration(d), 4 * RATE));
    Original(false);
  }

  useEffect(() => {
    transport.onState = State;
    transport.onFrame = Pos;
    transport.onError = note;
    const requestedId = new URLSearchParams(location.search).get("project");
    Promise.all([
      api<{ id: string; name: string }[]>("/api/projects"),
      refresh(),
      api<Settings>("/api/settings"),
    ])
      .then(async ([projects, , s]) => {
        Config(s);
        const requestedHit = requestedId
          ? projects.find((p) => p.id === requestedId)?.id
          : undefined;
        const id =
          requestedHit ??
          projects.find((p) => p.id === localStorage.getItem("studio-project"))
            ?.id ??
          projects
            .slice()
            .reverse()
            .find((p) => p.name === "信号花园 · 声音编排")?.id ??
          projects[0]?.id;
        const opened = id
          ? await api<Doc>("/api/projects/" + id)
          : await api<Doc>("/api/projects", { name: "未命名工程" });
        open(opened);
        if (requestedId && !requestedHit) {
          note(`未找到链接中的工程，已打开「${opened.name}」`);
        }
      })
      .catch((e) => Fail(e.message));
    return () => transport.stop();
  }, []);

  useEffect(() => {
    if (!pid) return;
    let ws: WebSocket | undefined;
    let stale = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      ws = new WebSocket(
        (location.protocol === "https:" ? "wss:" : "ws:") +
          "//" +
          location.host +
          "/ws/" +
          pid,
      );
      ws.onmessage = (e) => {
        if (stale) return;
        const d: Doc = JSON.parse(e.data);
        if (d.id === live.current?.id) apply(d);
      };
      ws.onopen = () => {
        if (!stale) Online(true);
      };
      ws.onclose = () => {
        if (!stale) {
          Online(false);
          retry = setTimeout(connect, 900);
        }
      };
    };
    connect();
    return () => {
      stale = true;
      ws?.close();
      clearTimeout(retry);
    };
  }, [pid]);

  function start(at: number, rateOverride?: number) {
    if (doc) {
      stopAudition();
      void transport.play(
        doc,
        at,
        bounds,
        original ? (clip?.id ?? "") : "",
        rateOverride ?? rate,
      );
    }
  }

  function seek(sample: number) {
    sample = Math.max(0, Math.min(length, Math.round(sample)));
    setSeekNonce((n) => n + 1);
    if (transport.active) start(sample);
    else transport.seek(sample);
  }

  function toggle() {
    if (transport.active) transport.stop();
    else start(pos);
  }

  useEffect(() => {
    if (transport.active) start(transport.position);
  }, [
    doc?.revision,
    original,
    original ? selected : "",
    loop,
    loopA,
    loopB,
    rate,
  ]);

  async function commit(
    ops: Op[],
    rev?: number,
    opts?: { silent?: boolean },
  ) {
    if (!doc) return;
    try {
      const d = await api<Doc>("/api/projects/" + doc.id + "/ops", {
        revision: rev ?? live.current?.revision ?? doc.revision,
        ops,
      });
      if (live.current?.id === d.id) apply(d);
    } catch (e) {
      if (!opts?.silent) note((e as Error).message);
      if (live.current?.id === doc.id)
        apply(await api<Doc>("/api/projects/" + doc.id));
      throw e;
    }
  }

  const edit = async (ops: Op[], rev?: number) => {
    try {
      await commit(ops, rev);
    } catch {}
  };

  function copyClips(ids: string[]) {
    if (!doc || !ids.length) return;
    const picked = doc.clips
      .filter((c) => ids.includes(c.id))
      .sort((a, b) => a.start - b.start);
    if (!picked.length) return;
    setClipboard(picked);
    note(`已复制 ${picked.length} 个片段（Ctrl+V 粘贴到播放头）`);
  }

  function buildPasteOps(
    items: Clip[],
    targetAt: number,
    overrideTrackId?: string,
  ): Op[] {
    if (!doc || !items.length) return [];
    const sorted = items.slice().sort((a, b) => a.start - b.start);
    const baseStart = sorted[0].start;
    const fallbackTrack = doc.tracks[0]?.id;
    if (!fallbackTrack) return [];
    return sorted.map((c) => {
      const targetTrackId =
        overrideTrackId ??
        (doc.tracks.some((t) => t.id === c.track) ? c.track : fallbackTrack);
      const targetTrack = doc.tracks.find((t) => t.id === targetTrackId);
      const effFades = effectiveClipFades(c);
      const op: Op = {
        type: "add",
        asset: c.asset,
        track: targetTrackId,
        start: Math.max(0, Math.round(targetAt + (c.start - baseStart))),
        sourceIn: c.sourceIn,
        sourceOut: c.sourceOut,
        name: c.name,
        gain: c.gain,
        pan: c.pan,
        fadeIn: effFades.fadeIn,
        fadeOut: effFades.fadeOut,
        denoise: c.denoise,
        normalize: c.normalize,
        duck: targetTrack?.role === "bgm" ? c.duck : false,
        ...(c.asmr ? { asmr: c.asmr } : {}),
        ...(c.asmrTags ? { asmrTags: c.asmrTags } : {}),
      };
      return op;
    });
  }

  async function pasteClips(
    items: Clip[],
    targetAt: number,
    overrideTrackId?: string,
    label = "已粘贴",
  ) {
    if (!doc || !items.length) return;
    const ops = buildPasteOps(items, targetAt, overrideTrackId);
    if (!ops.length) return;
    const beforeIds = new Set(doc.clips.map((c) => c.id));
    try {
      const next = await api<Doc>("/api/projects/" + doc.id + "/ops", {
        revision: live.current?.revision ?? doc.revision,
        ops,
      });
      if (live.current?.id === next.id) apply(next);
      const added = next.clips.filter((c) => !beforeIds.has(c.id));
      if (added.length) {
        const addedIds = added.map((c) => c.id);
        choose(addedIds, addedIds[0]);
      }
      note(`${label} ${ops.length} 个片段，按 Ctrl+Z 撤销`);
    } catch (e) {
      note((e as Error).message);
      if (live.current?.id === doc.id)
        apply(await api<Doc>("/api/projects/" + doc.id));
    }
  }

  async function deleteClips(ids: string[]) {
    if (!doc || !ids.length) return;
    const ops: Op[] = ids.map((id) => ({ type: "delete", id }));
    try {
      await commit(ops);
      choose([], "");
      note(
        ids.length > 1
          ? `已删除 ${ids.length} 个片段，按 Ctrl+Z 撤销`
          : "已删除片段，按 Ctrl+Z 撤销",
      );
    } catch {}
  }

  async function rippleDeleteClips(ids: string[], scope: "track" | "all") {
    if (!doc || !ids.length) return;
    const chosen = doc.clips.filter((c) => ids.includes(c.id));
    if (!chosen.length) return;
    const uniqueTracks = Array.from(new Set(chosen.map((c) => c.track)));
    let op: Op;
    if (scope === "all") {
      op = { type: "ripple-delete", ids };
    } else if (uniqueTracks.length === 1) {
      op = { type: "ripple-delete", ids, track: uniqueTracks[0] };
    } else {
      op = { type: "ripple-delete", ids, scope: "track" };
    }
    try {
      await commit([op]);
      choose([], "");
      note(
        `已波纹删除 ${ids.length} 个片段（${scope === "all" ? "全部音轨前移" : "当前轨前移"}），按 Ctrl+Z 撤销`,
      );
    } catch {}
  }

  function hasGapAt(at: number, trackId: string | null): boolean {
    if (!doc) return false;
    const scoped = trackId
      ? doc.clips.filter((c) => c.track === trackId)
      : doc.clips;
    if (scoped.some((c) => c.start <= at && at < end(c))) return false;
    const prevEnd = scoped.reduce(
      (acc, c) => (end(c) <= at ? Math.max(acc, end(c)) : acc),
      0,
    );
    let nextStart = Infinity;
    for (const c of scoped) {
      if (c.start > at && c.start < nextStart) nextStart = c.start;
    }
    return Number.isFinite(nextStart) && nextStart > prevEnd;
  }

  async function closeGapAt(at: number, trackId: string | null) {
    if (!doc) return;
    const op: Op = trackId
      ? { type: "close-gap", at, track: trackId }
      : { type: "close-gap", at };
    try {
      await commit([op]);
      note(
        `已合拢空白（${trackId ? "当前轨" : "全部音轨"}），按 Ctrl+Z 撤销`,
      );
    } catch {}
  }

  async function insertTrackBelow(track: Track, trackIndex: number) {
    if (!doc) return;
    const id = newTrackId();
    const defaultName = trackRoles[track.role] ?? "音频";
    const countSame = doc.tracks.filter((t) => t.role === track.role).length;
    const name = `${defaultName} ${countSame + 1}`;
    await edit([
      { type: "track.add", id, role: track.role, name },
      { type: "track.move", id, index: trackIndex + 1 },
    ]);
    note(`已在「${track.name}」下方新建音轨「${name}」`);
  }

  function openGapAt(sample: number, targetTrackId: string | null = null) {
    transport.stop();
    const raw = Math.max(0, Math.round(sample));
    seek(raw);
    setGapAt(raw);
    setGapTrackId(targetTrackId);
    Modal("gap");
  }

  function openContextMenu(e: React.MouseEvent, nextMenu: ContextMenuState) {
    const targetEl = e.target as HTMLElement | null;
    const activeEl = document.activeElement as HTMLElement | null;
    const focusCandidate =
      targetEl?.closest<HTMLElement>(".clip, button, [tabindex='0']") ??
      (activeEl && activeEl !== document.body ? activeEl : null);
    setMenuReturnFocus(focusCandidate);
    setMenu(nextMenu);
  }

  // Global keyboard shortcuts
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (dialog || range || trackDialog !== null || menu !== null) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input,textarea,select,[contenteditable]")) return;

      const k = e.key.toLowerCase();
      if (k === " ") {
        // Do not hijack Space when focused on interactive buttons/links (except timeline clips)
        if (target?.closest("button,a,[role='button']:not(.clip)")) return;
        e.preventDefault();
        toggle();
      } else if (
        (k === "delete" || k === "backspace") &&
        selectedIds.length > 0
      ) {
        e.preventDefault();
        if (e.shiftKey) {
          void rippleDeleteClips(selectedIds, "track");
        } else {
          void deleteClips(selectedIds);
        }
      } else if ((e.ctrlKey || e.metaKey) && k === "c") {
        if (selectedIds.length > 0 && !window.getSelection()?.toString()) {
          e.preventDefault();
          copyClips(selectedIds);
        }
      } else if ((e.ctrlKey || e.metaKey) && k === "v") {
        if (clipboard.length > 0) {
          e.preventDefault();
          void pasteClips(clipboard, pos);
        }
      } else if (
        k === "m" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        const trackObj = clip
          ? doc?.tracks.find((t) => t.id === clip.track)
          : undefined;
        if (trackObj) {
          e.preventDefault();
          void edit([
            {
              type: "track",
              id: trackObj.id,
              set: { muted: !trackObj.muted },
            },
          ]);
        }
      } else if (
        k === "s" &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        const trackObj = clip
          ? doc?.tracks.find((t) => t.id === clip.track)
          : undefined;
        if (trackObj) {
          e.preventDefault();
          void edit([
            {
              type: "track",
              id: trackObj.id,
              set: { solo: !trackObj.solo },
            },
          ]);
        }
      } else if (
        k === "s" &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        if (
          clip &&
          selectedIds.length === 1 &&
          clip.start < pos &&
          pos < end(clip)
        ) {
          e.preventDefault();
          void edit([{ type: "split", id: clip.id, at: pos }]);
        }
      } else if (
        k === "f" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        setFollowPlayhead((f) => !f);
      } else if (
        k === "j" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        const jump = e.shiftKey ? 5 * RATE : 2 * RATE;
        seek(pos - jump);
      } else if (
        k === "k" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        transport.stop();
      } else if (
        k === "l" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        if (!transport.active) {
          start(pos);
        } else {
          setRate((r) => (r === 1 ? 1.5 : r === 1.5 ? 2 : 1));
        }
      } else if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(k)) {
        e.preventDefault();
        void edit([{ type: k === "y" || e.shiftKey ? "redo" : "undo" }]);
      } else if (k === "arrowright" || k === "arrowleft") {
        if (e.ctrlKey || e.metaKey) return;
        const dir = k === "arrowright" ? 1 : -1;
        const step = e.shiftKey ? RATE : adaptiveStep(timelineScaleRef.current);
        if (e.altKey && selectedIds.length > 0 && doc) {
          e.preventDefault();
          const chosen = doc.clips.filter((c) => selectedIds.includes(c.id));
          if (!chosen.length) return;
          const minStart = Math.min(...chosen.map((c) => c.start));
          const delta = Math.max(-minStart, dir * step);
          if (delta !== 0) {
            if (chosen.length === 1) {
              void edit([
                {
                  type: "clip",
                  id: chosen[0].id,
                  set: { start: chosen[0].start + delta },
                },
              ]);
            } else {
              void edit([
                {
                  type: "clips.move",
                  ids: chosen.map((c) => c.id),
                  delta,
                },
              ]);
            }
          }
        } else if (!e.altKey) {
          e.preventDefault();
          seek(pos + dir * step);
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // --- 5 Context Menu Builders ---
  function openClipMenu(
    e: React.MouseEvent,
    clickedClip: Clip,
    clickSample: number,
    effectiveIds: string[],
  ) {
    if (!doc) return;
    const isSingle = effectiveIds.length === 1;
    const chosenClips = doc.clips.filter((c) => effectiveIds.includes(c.id));
    const canSplitAtClick =
      isSingle &&
      clickSample > clickedClip.start &&
      clickSample < end(clickedClip);
    const canSplitAtPos =
      isSingle && pos > clickedClip.start && pos < end(clickedClip);
    const minStart = Math.min(...chosenClips.map((c) => c.start));
    const maxEnd = Math.max(...chosenClips.map((c) => end(c)));
    const movableTracks = doc.tracks.filter((t) =>
      chosenClips.some((c) => c.track !== t.id),
    );
    const hasAnyFade = chosenClips.some((c) => {
      const eff = effectiveClipFades(c);
      return eff.fadeIn > 0 || eff.fadeOut > 0;
    });

    const items: ContextMenuEntry[] = [
      {
        id: "clip-play-here",
        label: `播放此处（${clock(clickSample)}）`,
        icon: <Play size={13} />,
        action: () => start(clickSample),
      },
      {
        id: "clip-split-here",
        label: "在右键处分割",
        icon: <Scissors size={13} />,
        disabled: !canSplitAtClick,
        disabledReason: !isSingle
          ? "仅支持单选"
          : !canSplitAtClick
            ? "不在片段内部"
            : undefined,
        action: () =>
          void edit([{ type: "split", id: clickedClip.id, at: clickSample }]),
      },
      {
        id: "clip-split-playhead",
        label: "在播放头处分割",
        icon: <Scissors size={13} />,
        shortcut: "S",
        disabled: !canSplitAtPos,
        disabledReason: !isSingle
          ? "仅支持单选"
          : !canSplitAtPos
            ? "播放头不在片段内"
            : undefined,
        action: () =>
          void edit([{ type: "split", id: clickedClip.id, at: pos }]),
      },
      { type: "separator" },
      {
        id: "clip-set-loop",
        label: "设为循环选区",
        icon: <Repeat2 size={13} />,
        action: () => {
          LA(minStart);
          LB(maxEnd);
          Loop(true);
          seek(minStart);
        },
      },
      {
        id: "clip-toggle-original",
        label: original ? "切换工程混音" : "切换片段原声",
        icon: <Headphones size={13} />,
        disabled: !isSingle,
        disabledReason: !isSingle ? "仅支持单选" : undefined,
        action: () => Original(!original),
      },
      { type: "separator" },
      {
        id: "clip-copy",
        label: isSingle
          ? "复制片段"
          : `复制已选 ${effectiveIds.length} 个片段`,
        icon: <Copy size={13} />,
        shortcut: "Ctrl+C",
        action: () => copyClips(effectiveIds),
      },
      {
        id: "clip-duplicate-playhead",
        label: "复制到播放头",
        icon: <ClipboardPaste size={13} />,
        action: () => void pasteClips(chosenClips, pos, undefined, "已复制到播放头"),
      },
      {
        id: "clip-duplicate-inplace",
        label: "就地复制一份",
        icon: <CopyPlus size={13} />,
        action: () =>
          void pasteClips(chosenClips, maxEnd, undefined, "已就地复制"),
      },
      { type: "separator" },
      {
        id: "clip-inspect",
        label: "片段属性…",
        icon: <SlidersHorizontal size={13} />,
        shortcut: "Enter",
        disabled: !isSingle,
        disabledReason: !isSingle ? "仅支持单选" : undefined,
        action: () => Modal("inspect"),
      },
      {
        id: "clip-asmr",
        label: "ASMR 优化与触发音分析…",
        icon: <Sparkles size={13} />,
        disabled: !isSingle,
        disabledReason: !isSingle ? "仅支持单选" : undefined,
        action: () => Modal("asmr"),
      },
      {
        id: "clip-clear-fades",
        label: "清除淡入淡出",
        icon: <RotateCcw size={13} />,
        disabled: !hasAnyFade,
        disabledReason: !hasAnyFade ? "无淡入淡出" : undefined,
        action: () => {
          const ops: Op[] = chosenClips
            .filter((c) => {
              const eff = effectiveClipFades(c);
              return eff.fadeIn > 0 || eff.fadeOut > 0;
            })
            .map((c) => ({
              type: "clip",
              id: c.id,
              set: { fadeIn: 0, fadeOut: 0 },
            }));
          if (ops.length) void edit(ops);
        },
      },
      {
        id: "clip-move-track",
        label: "移动到音轨",
        icon: <ArrowUpDown size={13} />,
        disabled: movableTracks.length === 0,
        disabledReason: movableTracks.length === 0 ? "无其他音轨" : undefined,
        children: movableTracks.map((t) => ({
          id: "move-to-" + t.id,
          label: `${String(doc.tracks.indexOf(t) + 1).padStart(2, "0")} ${t.name}`,
          accent: t.color,
          action: () => {
            const ops: Op[] = chosenClips
              .filter((c) => c.track !== t.id)
              .map((c) => ({
                type: "clip",
                id: c.id,
                set: {
                  track: t.id,
                  ...(t.role !== "bgm" && c.duck ? { duck: false } : {}),
                },
              }));
            if (ops.length) void edit(ops);
          },
        })),
      },
      { type: "separator" },
      {
        id: "clip-ripple-delete-track",
        label: "波纹删除（单轨）",
        icon: <ArrowLeftToLine size={13} />,
        shortcut: "Shift+Del",
        danger: true,
        action: () => void rippleDeleteClips(effectiveIds, "track"),
      },
      {
        id: "clip-ripple-delete-all",
        label: "波纹删除（全部音轨）",
        icon: <ArrowLeftToLine size={13} />,
        danger: true,
        action: () => void rippleDeleteClips(effectiveIds, "all"),
      },
      {
        id: "clip-delete",
        label: isSingle
          ? "删除片段"
          : `批量删除已选 ${effectiveIds.length} 个片段`,
        icon: <Trash2 size={13} />,
        shortcut: "Del",
        danger: true,
        action: () => void deleteClips(effectiveIds),
      },
    ];
    openContextMenu(e, { x: e.clientX, y: e.clientY, zone: "clip", items });
  }

  function openLaneMenu(
    e: React.MouseEvent,
    track: Track,
    trackIndex: number,
    clickSample: number,
  ) {
    const canCloseTrackGap = hasGapAt(clickSample, track.id);
    const canCloseAllGap = hasGapAt(clickSample, null);
    const items: ContextMenuEntry[] = [
      {
        id: "lane-seek",
        label: `将播放头移至此处（${clock(clickSample)}）`,
        icon: <Play size={13} />,
        action: () => seek(clickSample),
      },
      {
        id: "lane-add-selected-asset",
        label: chip
          ? `在此处放入「${chip.name}」`
          : "在此处放入已选素材",
        icon: <Plus size={13} />,
        disabled: !chip,
        disabledReason: !chip ? "未选中素材" : undefined,
        action: () => {
          if (chip)
            void edit([
              { type: "add", asset: chip.id, track: track.id, start: clickSample },
            ]);
        },
      },
      {
        id: "lane-paste",
        label:
          clipboard.length > 1
            ? `粘贴 ${clipboard.length} 个片段到此轨此处`
            : "粘贴片段到此轨此处",
        icon: <ClipboardPaste size={13} />,
        shortcut: "Ctrl+V",
        disabled: clipboard.length === 0,
        disabledReason: clipboard.length === 0 ? "剪贴板为空" : undefined,
        action: () => void pasteClips(clipboard, clickSample, track.id),
      },
      { type: "separator" },
      {
        id: "lane-insert-gap",
        label: "从此处插入空白…",
        icon: <BetweenHorizontalStart size={13} />,
        action: () => openGapAt(clickSample, track.id),
      },
      {
        id: "lane-close-gap-track",
        label: "合拢此处空白（当前轨）",
        icon: <ArrowLeftToLine size={13} />,
        disabled: !canCloseTrackGap,
        disabledReason: !canCloseTrackGap ? "此处无空白" : undefined,
        action: () => void closeGapAt(clickSample, track.id),
      },
      {
        id: "lane-close-gap-all",
        label: "合拢此处空白（全轨）",
        icon: <ArrowLeftToLine size={13} />,
        disabled: !canCloseAllGap,
        disabledReason: !canCloseAllGap ? "全轨此处无空白" : undefined,
        action: () => void closeGapAt(clickSample, null),
      },
      {
        id: "lane-add-track-below",
        label: "在此轨下方新建音轨",
        icon: <Plus size={13} />,
        action: () => void insertTrackBelow(track, trackIndex),
      },
    ];
    if (selectedIds.length > 0) {
      items.push(
        { type: "separator" },
        {
          id: "lane-clear-selection",
          label: "取消选中",
          icon: <X size={13} />,
          action: () => choose([], ""),
        },
      );
    }
    openContextMenu(e, { x: e.clientX, y: e.clientY, zone: "lane", items });
  }

  function openRulerMenu(
    e: React.MouseEvent,
    clickSample: number,
    fitAll: () => void,
  ) {
    const items: ContextMenuEntry[] = [
      {
        id: "ruler-seek",
        label: `跳到此处（${clock(clickSample)}）`,
        icon: <Play size={13} />,
        action: () => seek(clickSample),
      },
      { type: "separator" },
      {
        id: "ruler-loop-a",
        label: "设为循环起点 (A)",
        icon: <Focus size={13} />,
        disabled: clickSample >= length,
        disabledReason: clickSample >= length ? "须小于片尾" : undefined,
        action: () => {
          const nextB =
            loopB > clickSample
              ? loopB
              : Math.min(length, clickSample + 4 * RATE);
          LA(clickSample);
          if (nextB > clickSample) {
            LB(nextB);
            Loop(true);
          }
        },
      },
      {
        id: "ruler-loop-b",
        label: "设为循环终点 (B)",
        icon: <Focus size={13} />,
        disabled: clickSample <= 0,
        disabledReason: clickSample <= 0 ? "须大于 00:00" : undefined,
        action: () => {
          const nextA =
            loopA < clickSample
              ? loopA
              : Math.max(0, clickSample - 4 * RATE);
          LA(nextA);
          LB(clickSample);
          Loop(true);
        },
      },
      {
        id: "ruler-loop-clear",
        label: "清除循环选区",
        icon: <X size={13} />,
        disabled: !loop,
        disabledReason: !loop ? "未开启循环" : undefined,
        action: () => Loop(false),
      },
      { type: "separator" },
      {
        id: "ruler-insert-gap",
        label: "从此处插入全轨空白…",
        icon: <BetweenHorizontalStart size={13} />,
        action: () => openGapAt(clickSample, null),
      },
      {
        id: "ruler-fit-all",
        label: "适配全片",
        icon: <Maximize2 size={13} />,
        action: fitAll,
      },
    ];
    openContextMenu(e, { x: e.clientX, y: e.clientY, zone: "ruler", items });
  }

  function openTrackHeaderMenu(
    e: React.MouseEvent,
    track: Track,
    trackIndex: number,
  ) {
    if (!doc) return;
    const clipCount = doc.clips.filter((c) => c.track === track.id).length;
    const items: ContextMenuEntry[] = [
      {
        id: "track-mute",
        label: track.muted ? "取消静音" : "静音",
        icon: track.muted ? <Volume2 size={13} /> : <VolumeX size={13} />,
        shortcut: "M",
        checked: track.muted,
        action: () =>
          void edit([
            { type: "track", id: track.id, set: { muted: !track.muted } },
          ]),
      },
      {
        id: "track-solo",
        label: track.solo ? "取消独奏" : "独奏",
        icon: <Headphones size={13} />,
        shortcut: "Shift+S",
        checked: track.solo,
        action: () =>
          void edit([
            { type: "track", id: track.id, set: { solo: !track.solo } },
          ]),
      },
      {
        id: "track-gain-reset",
        label: "增益归零 (0 dB)",
        icon: <RotateCcw size={13} />,
        disabled: track.gain === 0,
        disabledReason: track.gain === 0 ? "当前为 0 dB" : undefined,
        action: () =>
          void edit([{ type: "track", id: track.id, set: { gain: 0 } }]),
      },
      { type: "separator" },
      {
        id: "track-settings",
        label: "音轨设置（重命名 / 增益 / 声像）…",
        icon: <SlidersHorizontal size={13} />,
        action: () => TrackModal(track.id),
      },
      {
        id: "track-move-up",
        label: "上移音轨",
        icon: <ArrowUp size={13} />,
        disabled: trackIndex === 0,
        disabledReason: trackIndex === 0 ? "已在顶部" : undefined,
        action: () =>
          void edit([
            { type: "track.move", id: track.id, index: trackIndex - 1 },
          ]),
      },
      {
        id: "track-move-down",
        label: "下移音轨",
        icon: <ArrowDown size={13} />,
        disabled: trackIndex >= doc.tracks.length - 1,
        disabledReason:
          trackIndex >= doc.tracks.length - 1 ? "已在底部" : undefined,
        action: () =>
          void edit([
            { type: "track.move", id: track.id, index: trackIndex + 1 },
          ]),
      },
      {
        id: "track-add-below",
        label: "下方新建音轨",
        icon: <Plus size={13} />,
        action: () => void insertTrackBelow(track, trackIndex),
      },
      { type: "separator" },
      {
        id: "track-delete",
        label:
          clipCount > 0 ? `删除音轨（含 ${clipCount} 个片段）` : "删除音轨",
        icon: <Trash2 size={13} />,
        danger: true,
        action: async () => {
          try {
            await commit([{ type: "track.delete", id: track.id }]);
            note(
              clipCount > 0
                ? `已删除音轨「${track.name}」及 ${clipCount} 个片段，按 Ctrl+Z 撤销`
                : `已删除音轨「${track.name}」，按 Ctrl+Z 撤销`,
            );
          } catch {}
        },
      },
    ];
    openContextMenu(e, {
      x: e.clientX,
      y: e.clientY,
      zone: "track-header",
      items,
    });
  }

  function openAssetMenu(e: React.MouseEvent, a: Asset) {
    if (!doc) return;
    AssetKey(a.id);
    const isPlaying = auditionId === a.id;
    const defaultTrack = clip?.track ?? doc.tracks[0]?.id ?? "";
    const items: ContextMenuEntry[] = [
      {
        id: "asset-audition",
        label: isPlaying ? "停止试听" : "试听",
        icon: isPlaying ? <Square size={13} /> : <Play size={13} />,
        action: () => toggleAudition(a),
      },
      {
        id: "asset-insert-playhead",
        label: `放入当前播放头（${clock(pos)}）`,
        icon: <Plus size={13} />,
        disabled: !defaultTrack,
        disabledReason: !defaultTrack ? "工程暂无音轨" : undefined,
        action: () => {
          if (defaultTrack)
            void edit([
              { type: "add", asset: a.id, track: defaultTrack, start: pos },
            ]);
        },
      },
      {
        id: "asset-insert-dialog",
        label: "放入时间轴…",
        icon: <SlidersHorizontal size={13} />,
        action: () => chooseAdd(a),
      },
      { type: "separator" },
      {
        id: "asset-info",
        label: "素材信息与来源许可…",
        icon: <Info size={13} />,
        action: () => {
          AssetKey(a.id);
          Modal("asset");
        },
      },
    ];
    openContextMenu(e, { x: e.clientX, y: e.clientY, zone: "asset", items });
  }

  if (!doc || !settings)
    return (
      <main className="loading">
        <AudioLines size={40} aria-hidden="true" />
        <h1>AI Audio Studio</h1>
        <p>{fatal || "正在打开本地工作台…"}</p>
        {fatal && <button onClick={() => location.reload()}>重新连接</button>}
      </main>
    );

  const filtered = assets.filter(
    (a) =>
      a.audio &&
      (tab === "全部" ||
        (tab === "内置音效"
          ? a.attribution.provider === "内置合成库"
          : a.attribution.provider !== "内置合成库")) &&
      a.name.toLowerCase().includes(filter.toLowerCase()),
  );

  const inLibrary = (a: Asset) => {
    AssetKey(a.id);
    Drawer(true);
    Tab("全部");
    Filter("");
  };

  const chooseAdd = (a: Asset) => {
    AssetKey(a.id);
    Modal("add");
  };

  const sendButton = (
    name: string,
    Icon: typeof Play,
    cb: () => void,
    on = false,
  ) => (
    <button
      type="button"
      title={name}
      aria-label={name}
      className={"icon " + (on ? "active" : "")}
      onClick={cb}
    >
      <Icon size={17} aria-hidden="true" />
    </button>
  );

  return (
    <main
      className="studio"
      data-pos={pos}
      onContextMenu={(e) => {
        if (
          (e.target as HTMLElement).closest(
            "input,textarea,[contenteditable]",
          )
        ) {
          return;
        }
        e.preventDefault();
        setMenu(null);
      }}
    >
      <header className="topbar" onMouseDown={preventBarButtonFocus}>
        <div className="brand">
          <div className="brand-mark">
            <AudioLines size={22} aria-hidden="true" />
          </div>
          <h1>
            AI Audio <b>Studio</b>
          </h1>
        </div>
        <span className="separator" />
        <button
          type="button"
          className="project-btn"
          title={doc.name}
          onClick={() => Modal("projects")}
        >
          <FolderOpen size={15} aria-hidden="true" />
          <span>{doc.name}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        <span className="spacer" />
        <span className="sync" title={doc.lastEdit}>
          <i className={"status-dot " + (online ? "aqua" : "")} />
          <span className="sync-text">{online ? "已同步" : "连接中"}</span>{" "}
          <em>r{doc.revision}</em>
        </span>
        <button
          type="button"
          className="icon"
          title="工作台设置"
          aria-label="工作台设置"
          onClick={() => Modal("settings")}
        >
          <Settings2 size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="primary export"
          onClick={() => Modal("export")}
        >
          <Download size={16} aria-hidden="true" />
          导出
        </button>
      </header>

      <div className={"upper" + (drawer ? " drawer" : "")}>
        <section className="pane library">
          <header className="library-bar" onMouseDown={preventBarButtonFocus}>
            <button
              type="button"
              className="drawer-control"
              aria-label="素材库"
              aria-expanded={drawer}
              onClick={toggleLibrary}
            >
              <ChevronDown size={15} aria-hidden="true" />
              <Layers3 size={15} aria-hidden="true" />
              <strong>素材库</strong>
              <small>{assets.length}</small>
            </button>
            <button type="button" onClick={() => Modal("import")}>
              <Plus size={14} aria-hidden="true" />
              导入素材
            </button>
            {drawer && (
              <button type="button" onClick={() => Modal("search")}>
                <ListMusic size={14} aria-hidden="true" />
                找音效
              </button>
            )}
            <span className="spacer" />
            {drawer && chip && (
              <button type="button" onClick={() => Modal("asset")}>
                <Info size={13} aria-hidden="true" />
                素材信息
              </button>
            )}
          </header>
          <div className="library-content" hidden={!drawer}>
            <div className="filter">
              <Search size={14} aria-hidden="true" />
              <input
                placeholder="筛选素材…"
                aria-label="筛选素材"
                autoComplete="off"
                spellCheck={false}
                value={filter}
                onChange={(e) => Filter(e.target.value)}
              />
            </div>
            <div className="tabs">
              {["全部", "内置音效", "已导入"].map((k) => (
                <button
                  key={k}
                  type="button"
                  className={tab === k ? "on" : ""}
                  onClick={() => Tab(k)}
                >
                  {k}
                </button>
              ))}
            </div>
            <div className="asset-list">
              {filtered.map((a) => {
                const isAuditioning = auditionId === a.id;
                return (
                  <div
                    key={a.id}
                    data-asset-id={a.id}
                    className={
                      "asset " +
                      (assetKey === a.id ? "chosen " : "") +
                      (isAuditioning ? "auditioning" : "")
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openAssetMenu(e, a);
                    }}
                  >
                    <button
                      type="button"
                      className="asset-play"
                      title={
                        isAuditioning ? "停止试听 " + a.name : "试听 " + a.name
                      }
                      aria-label={
                        isAuditioning ? "停止试听 " + a.name : "试听 " + a.name
                      }
                      aria-pressed={isAuditioning}
                      onClick={() => toggleAudition(a)}
                    >
                      {isAuditioning ? (
                        <Square size={12} fill="currentColor" aria-hidden="true" />
                      ) : (
                        <Play size={12} fill="currentColor" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      className="asset-main"
                      aria-label={"素材 " + a.name}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData("asset", a.id)}
                      onClick={() => AssetKey(a.id)}
                      onDoubleClick={() => chooseAdd(a)}
                    >
                      <span className="asset-txt">
                        <strong>{a.name}</strong>
                        <small>
                          {a.format} <i /> {formatAssetDuration(a.samples)}
                        </small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="asset-add"
                      title={"添加 " + a.name}
                      aria-label={"添加 " + a.name}
                      onClick={() => chooseAdd(a)}
                    >
                      <Plus size={15} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
              {!filtered.length && <p className="hint">没有匹配的素材</p>}
            </div>
          </div>
        </section>

        <section className="edit-workspace">
          <div className="transport-bar" onMouseDown={preventBarButtonFocus}>
            <div className="clock-block">
              <span className="clock">
                {clock(pos)} <small>/ {clock(length)}</small>
              </span>
              <button
                type="button"
                className={"listen " + (original ? "on" : "")}
                title="切换选中片段原声与混音"
                disabled={!clip || selectedIds.length !== 1}
                onClick={() => Original(!original)}
              >
                <Headphones size={14} aria-hidden="true" />
                {original ? "片段原声" : "工程混音"}
              </button>
            </div>
            <div className="transport">
              <div>
                {sendButton("回到开始", SkipBack, () => seek(0))}
                {sendButton("后退一秒", Rewind, () => seek(pos - RATE))}
                <button
                  type="button"
                  aria-label={state === "暂停" ? "播放" : "暂停"}
                  className="play"
                  onClick={toggle}
                >
                  {state === "暂停" ? (
                    <Play fill="currentColor" size={19} aria-hidden="true" />
                  ) : (
                    <Pause size={18} aria-hidden="true" />
                  )}
                </button>
                {sendButton("前进一秒", FastForward, () => seek(pos + RATE))}
                {sendButton(
                  "循环试听",
                  Repeat2,
                  () => {
                    if (!loop && loopB <= loopA) {
                      LA(0);
                      LB(Math.min(length, 4 * RATE));
                    }
                    Loop(!loop);
                  },
                  loop,
                )}
              </div>
              <button
                type="button"
                className={"range-button" + (bounds ? " on" : "")}
                aria-label="选区"
                title={
                  bounds
                    ? `循环选区 ${clock(bounds[0])} – ${clock(bounds[1])}`
                    : "设置循环选区"
                }
                onClick={() => {
                  setRangeError("");
                  Range(!range);
                }}
              >
                <Focus size={14} aria-hidden="true" />
                选区
              </button>
              <button
                type="button"
                className={"rate-button" + (rate !== 1 ? " on" : "")}
                aria-label={`播放倍速 ${rate}x`}
                data-playback-rate={rate}
                title="切换试听倍速（1x / 1.5x / 2x · 快捷键 J 倒退 / K 暂停 / L 播放与加速）"
                onClick={() =>
                  setRate((r) => (r === 1 ? 1.5 : r === 1.5 ? 2 : 1))
                }
              >
                {rate}x
              </button>
              {bounds && (
                <span className="loop-readout" title="当前循环范围">
                  {clock(bounds[0])} – {clock(bounds[1])}
                </span>
              )}
            </div>
            <Meter player={transport} playing={state === "播放"} />
          </div>

          <Timeline
            setRegion={(a, b) => {
              LA(a);
              LB(b);
              Loop(true);
              seek(a);
            }}
            manage={(id) => TrackModal(id)}
            doc={doc}
            pos={pos}
            playing={state === "播放" || state === "缓冲"}
            seekNonce={seekNonce}
            followPlayhead={followPlayhead}
            onToggleFollow={() => setFollowPlayhead((f) => !f)}
            onScaleChange={(s) => {
              timelineScaleRef.current = s;
            }}
            selected={selected}
            selectedIds={selectedIds}
            choose={choose}
            seek={seek}
            edit={edit}
            inspect={() => Modal("inspect")}
            insertGap={() => openGapAt(pos, null)}
            openAsmr={() => Modal("asmr")}
            loop={bounds}
            add={(asset, track, start) =>
              void edit([{ type: "add", asset, track, start }])
            }
            onClipContextMenu={openClipMenu}
            onLaneContextMenu={openLaneMenu}
            onRulerContextMenu={openRulerMenu}
            onTrackHeaderContextMenu={openTrackHeaderMenu}
          />
        </section>
      </div>

      {trackDialog !== null && (
        <TrackDialog
          doc={doc}
          track={doc.tracks.find((t) => t.id === trackDialog)}
          close={() => TrackModal(null)}
          commit={commit}
          notify={note}
        />
      )}

      <footer className="statusbar" aria-live="polite">
        <span>
          <span className="status-dot aqua" />
          {state === "暂停" ? "就绪" : state}
        </span>
        <span>
          <Volume2 size={13} aria-hidden="true" />
          48 kHz / 立体声
        </span>
        <span>{doc.clips.length} 个片段</span>
        <span className="spacer" />
        <span className="shortcut-bar">
          <Keyboard size={13} aria-hidden="true" />
          空格 播放 · J/K/L 变速 · S 分割 · Shift+Del 波纹删 · M/Shift+S 静/独 · F 跟随 · 右键 更多
        </span>
      </footer>

      {notice && (
        <div role="status" aria-live="polite" className="toast">
          <Info size={16} aria-hidden="true" />
          <span>{notice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => Notice("")}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      {range && (
        <ModalShell
          title="循环选区"
          close={() => {
            setRangeError("");
            Range(false);
          }}
          short
        >
          <form
            className="dialog-body"
            onSubmit={(e) => {
              e.preventDefault();
              setRangeError("");
              const v = new FormData(e.currentTarget);
              const a = parseTimeToSamples(String(v.get("a") ?? ""));
              const b = parseTimeToSamples(String(v.get("b") ?? ""));
              if (a === null || b === null) {
                setRangeError("时间格式无效，请输入 MM:SS.mmm 或非负秒数");
                return;
              }
              if (!(a >= 0 && a < b && b <= length)) {
                setRangeError(
                  `选区须位于工程时长（00:00.000 – ${clock(length)}）内`,
                );
                return;
              }
              LA(a);
              LB(b);
              Loop(true);
              seek(a);
              Range(false);
            }}
          >
            <div className="form-grid">
              <label>
                循环入点（秒）
                <input
                  required
                  data-autofocus
                  name="a"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  spellCheck={false}
                  defaultValue={formatTimecode(loopA)}
                  placeholder="MM:SS.mmm 或秒"
                />
              </label>
              <label>
                循环出点（秒）
                <input
                  required
                  name="b"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  spellCheck={false}
                  defaultValue={formatTimecode(loopB)}
                  placeholder="MM:SS.mmm 或秒"
                />
              </label>
            </div>
            <small className="field-note">
              支持 MM:SS.mmm（如 00:02.500）或纯秒数（如 2.5）；工程总长{" "}
              {clock(length)}
            </small>
            <div className="row">
              <button className="primary">设置循环</button>
              {loop && (
                <button
                  type="button"
                  onClick={() => {
                    Loop(false);
                    Range(false);
                  }}
                >
                  关闭循环
                </button>
              )}
            </div>
            {rangeError && (
              <p role="alert" className="error">
                {rangeError}
              </p>
            )}
          </form>
        </ModalShell>
      )}

      {dialog === "asmr" && (
        <AsmrDialog
          doc={doc}
          clip={clip}
          close={() => Modal("")}
          edit={commit}
          refresh={refresh}
          applyDoc={apply}
          selectClip={(id) => choose(id ? [id] : [], id)}
          seek={seek}
          notify={note}
        />
      )}

      {dialog && dialog !== "asmr" && (
        <Dialogs
          position={dialog === "gap" && gapAt !== null ? gapAt : pos}
          key={dialog + ":" + (gapTrackId ?? "all") + ":" + (gapAt ?? "pos")}
          type={dialog}
          doc={doc}
          clip={clip}
          settings={settings}
          close={() => {
            setGapTrackId(null);
            setGapAt(null);
            Modal("");
          }}
          edit={commit}
          refresh={refresh}
          open={open}
          notify={note}
          config={Config}
          asset={chip}
          afterImport={inLibrary}
          gapTrackId={gapTrackId}
        />
      )}

      {menu && <ContextMenu menu={menu} close={() => setMenu(null)} />}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
