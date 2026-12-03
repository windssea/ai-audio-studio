import {
  useEffect,
  useMemo,
  useState,
  useRef,
  PointerEvent,
  MouseEvent,
  CSSProperties,
} from "react";
import { useMarquee } from "./useMarquee";
import { ClipWave } from "./ClipWave";
import {
  AudioLines,
  Plus,
  Mic,
  Wind,
  Footprints,
  Zap,
  Music2,
  Magnet,
  ZoomIn,
  ZoomOut,
  Scissors,
  BetweenHorizontalStart,
  Undo2,
  Redo2,
  SlidersHorizontal,
  Maximize2,
  BoxSelect,
  Sparkles,
} from "lucide-react";
import { PRESET_LABELS } from "./AsmrDialog";
import {
  Clip,
  Doc,
  Track,
  RATE,
  Op,
  end,
  duration,
  clock,
  isTrackAudible,
} from "./types";

const icons: Record<string, typeof Mic> = {
  audio: AudioLines,
  dialogue: Mic,
  ambience: Wind,
  foley: Footprints,
  sfx: Zap,
  bgm: Music2,
};
const LABEL = 170;
const scales = [
  256, 384, 512, 768, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072,
  262144,
];

type Props = {
  setRegion: (a: number, b: number) => void;
  manage: (id: string) => void;
  doc: Doc;
  pos: number;
  selected: string;
  selectedIds: string[];
  choose: (ids: string[], lead: string) => void;
  seek: (s: number) => void;
  edit: (ops: Op[], rev?: number) => Promise<void>;
  inspect: () => void;
  insertGap: () => void;
  openAsmr: () => void;
  add: (asset: string, track: string, start: number) => void;
  loop: [number, number] | null;
  onClipContextMenu: (
    e: MouseEvent,
    clip: Clip,
    clickSample: number,
    effectiveIds: string[],
  ) => void;
  onLaneContextMenu: (
    e: MouseEvent,
    track: Track,
    trackIndex: number,
    clickSample: number,
  ) => void;
  onRulerContextMenu: (
    e: MouseEvent,
    clickSample: number,
    fitAll: () => void,
  ) => void;
  onTrackHeaderContextMenu: (
    e: MouseEvent,
    track: Track,
    trackIndex: number,
  ) => void;
};

function formatDb(value: number) {
  if (value === 0) return "0 dB";
  const rounded = Number(value.toFixed(1));
  return `${rounded > 0 ? "+" : ""}${rounded} dB`;
}

function TrackGain({
  gain,
  name,
  revision,
  commit,
}: {
  gain: number;
  name: string;
  revision: number;
  commit: (value: number, revision: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const gestureRevision = useRef<number | null>(null);
  const begin = () => {
    gestureRevision.current ??= revision;
  };
  const finish = async (value: number) => {
    const base = gestureRevision.current;
    if (base === null) return;
    gestureRevision.current = null;
    try {
      if (value !== gain) await commit(value, base);
    } finally {
      setDraft(null);
    }
  };
  const resetZero = () => {
    gestureRevision.current = null;
    setDraft(null);
    if (gain !== 0) void commit(0, revision);
  };
  const shown = draft ?? gain;
  return (
    <div className="track-gain-row">
      <input
        aria-label={name + " 音量"}
        type="range"
        min="-96"
        max="24"
        step="1"
        value={shown}
        title={`${formatDb(shown)}（双击归零 0 dB）`}
        onPointerDown={begin}
        onKeyDown={begin}
        onChange={(e) => setDraft(+e.target.value)}
        onPointerUp={(e) => void finish(+e.currentTarget.value)}
        onKeyUp={(e) => void finish(+e.currentTarget.value)}
        onBlur={(e) => void finish(+e.currentTarget.value)}
        onDoubleClick={resetZero}
        onPointerCancel={() => {
          gestureRevision.current = null;
          setDraft(null);
        }}
      />
      <span
        className={"track-db" + (shown === 0 ? " zero" : "")}
        title="双击归零 0 dB"
        onDoubleClick={resetZero}
      >
        {formatDb(shown)}
      </span>
    </div>
  );
}

export default function Timeline({
  setRegion,
  manage,
  doc,
  pos,
  selected,
  selectedIds,
  choose,
  seek,
  edit,
  inspect,
  insertGap,
  openAsmr,
  add,
  loop,
  onClipContextMenu,
  onLaneContextMenu,
  onRulerContextMenu,
  onTrackHeaderContextMenu,
}: Props) {
  const [scale, S] = useState(768);
  const [offset, O] = useState(0);
  const [snap, G] = useState(true);
  const [width, W] = useState(1000);

  const primary = doc.clips.find((c) => c.id === selected);
  const canSplit =
    !!primary &&
    selectedIds.length === 1 &&
    primary.start < pos &&
    pos < end(primary);

  const [ghost, H] = useState<{
    ids: string[];
    dx: number;
    mode: string;
    hoverTrack?: string;
    clientX: number;
    clientY: number;
    previewSample: number;
    fadeValue?: number;
  } | null>(null);

  const [assetDrop, setAssetDrop] = useState<{
    trackId: string;
    sample: number;
    clientX: number;
    clientY: number;
  } | null>(null);

  const box = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);

  type Gesture = {
    id: string;
    ids: string[];
    minStart: number;
    x: number;
    mode: string;
    revision: number;
    scale: number;
  };
  const gesture = useRef<Gesture | null>(null);

  const scrollBox = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(400);
  useEffect(() => {
    const el = scrollBox.current;
    if (!el) return;
    const resize = () => setHeight(el.clientHeight);
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    return () => observer.disconnect();
  }, []);

  // Overlapping clips remain simultaneously editable and audible on separate strips of the same track.
  const layout = useMemo(() => {
    const band = new Map<string, number>(),
      rows = new Map<string, number>();
    for (const t of doc.tracks) {
      const occupied: number[] = [];
      for (const c of doc.clips
        .filter((c) => c.track === t.id)
        .sort((a, b) => a.start - b.start)) {
        let i = occupied.findIndex((stop) => stop <= c.start);
        if (i < 0) i = occupied.length;
        occupied[i] = end(c);
        band.set(c.id, i);
      }
      rows.set(t.id, Math.max(1, occupied.length));
    }
    return {
      band,
      rows,
      total: Array.from(rows.values()).reduce((a, b) => a + b, 0),
    };
  }, [doc.tracks, doc.clips]);

  const rowHeight = Math.max(
    58,
    Math.floor((height - 24) / Math.max(1, layout.total)),
  );
  const len = duration(doc);
  const span = width * scale;
  const maxOff = Math.max(0, len + RATE - span);
  const off = Math.min(offset, maxOff);
  const marquee = useMarquee(choose, seek, off, scale, len);

  const rulerStart = useRef<number | null>(null);
  const [rulerDraft, setRulerDraft] = useState<[number, number] | null>(null);
  const region = rulerDraft ?? loop;

  function sampleFromClientX(clientX: number, rectLeft: number, clampLen = true) {
    const raw = Math.round(off + (clientX - rectLeft) * scale);
    return clampLen
      ? Math.max(0, Math.min(len, raw))
      : Math.max(0, raw);
  }

  function rulerSample(e: PointerEvent<HTMLDivElement>) {
    return sampleFromClientX(
      e.clientX,
      e.currentTarget.getBoundingClientRect().left,
      true,
    );
  }

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ob = new ResizeObserver(() =>
      W(Math.max(100, Math.floor(el.clientWidth - LABEL))),
    );
    ob.observe(el);
    return () => ob.disconnect();
  }, []);

  useEffect(() => {
    if (pos < off || pos >= off + span)
      O(Math.max(0, pos - Math.round(span * 0.2)));
  }, [pos]);

  function zoom(
    direction: number,
    anchorSample?: number,
    anchorRatio?: number,
  ) {
    const idx = scales.indexOf(scale);
    const nextIdx = Math.max(0, Math.min(scales.length - 1, idx + direction));
    const next = scales[nextIdx];
    if (next === scale) return;
    const nextSpan = width * next;
    const nextMaxOff = Math.max(0, len + RATE - nextSpan);
    let nextOff: number;
    if (anchorSample !== undefined && anchorRatio !== undefined) {
      nextOff = Math.round(anchorSample - anchorRatio * nextSpan);
    } else if (pos >= off && pos <= off + span) {
      // Playhead is visible: zoom around playhead
      nextOff = Math.round(pos - ((pos - off) / scale) * next);
    } else {
      // Playhead is offscreen: zoom around viewport center to prevent jarring jumps
      const center = off + span / 2;
      nextOff = Math.round(center - nextSpan / 2);
    }
    O(Math.max(0, Math.min(nextMaxOff, nextOff)));
    S(next);
  }

  const fitAll = () => {
    S(scales.find((v) => v * width >= len) ?? scales.at(-1)!);
    O(0);
  };

  // Non-passive wheel handler on lanes: Ctrl/Cmd+Wheel zooms around cursor, Shift+Wheel or deltaX pans horizontally
  const navRef = useRef({ off, span, scale, width, maxOff, zoom });
  navRef.current = { off, span, scale, width, maxOff, zoom };

  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const cur = navRef.current;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const ratio = Math.max(
          0,
          Math.min(1, (e.clientX - rect.left) / Math.max(1, cur.width)),
        );
        const anchor = cur.off + ratio * cur.span;
        cur.zoom(e.deltaY > 0 ? 1 : -1, anchor, ratio);
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        const rawDelta =
          e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX)
            ? e.deltaY
            : e.deltaX;
        const nextOff = Math.max(
          0,
          Math.min(cur.maxOff, cur.off + Math.round(rawDelta * cur.scale * 1.5)),
        );
        O(nextOff);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const clearDrop = () => setAssetDrop(null);
    window.addEventListener("dragend", clearDrop);
    window.addEventListener("drop", clearDrop);
    return () => {
      window.removeEventListener("dragend", clearDrop);
      window.removeEventListener("drop", clearDrop);
    };
  }, []);

  const visible = doc.clips.filter((c) => end(c) > off && c.start < off + span);
  const ticks =
    [0.25, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600].find(
      (v) => (v * RATE) / scale >= 67,
    ) ?? 1200;

  function snapTime(target: number, moving: string[]) {
    if (!snap) return Math.round(target);
    const grid = Math.round(target / (RATE * 0.1)) * RATE * 0.1;
    const points = [
      pos,
      grid,
      ...doc.clips
        .filter((q) => !moving.includes(q.id))
        .flatMap((q) => [q.start, end(q)]),
    ];
    const nearest = points.reduce(
      (v, p) => (Math.abs(p - target) < Math.abs(v - target) ? p : v),
      grid,
    );
    return Math.abs(nearest - target) <= scale * 7
      ? Math.round(nearest)
      : Math.round(target);
  }

  function down(e: PointerEvent, c: Clip, mode: string) {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (mode === "move" && (e.ctrlKey || e.metaKey)) {
      const same = primary?.track === c.track ? selectedIds : [];
      const ids = same.includes(c.id)
        ? same.filter((id) => id !== c.id)
        : [...same, c.id];
      choose(ids, ids.includes(c.id) ? c.id : (ids.at(-1) ?? ""));
      return;
    }
    if (mode === "move" && e.shiftKey && primary?.track === c.track) {
      const sorted = doc.clips
        .filter((q) => q.track === c.track)
        .sort((a, b) => a.start - b.start);
      const indices = [sorted.indexOf(primary), sorted.indexOf(c)].sort(
        (a, b) => a - b,
      );
      choose(
        sorted.slice(indices[0], indices[1] + 1).map((q) => q.id),
        c.id,
      );
      return;
    }
    const ids =
      mode === "move" && selectedIds.includes(c.id) ? selectedIds : [c.id];
    choose(ids, c.id);
    const minStart = Math.min(
      ...doc.clips.filter((q) => ids.includes(q.id)).map((q) => q.start),
    );
    gesture.current = {
      id: c.id,
      ids,
      minStart,
      x: e.clientX,
      mode,
      revision: doc.revision,
      scale,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function displacement(g: Gesture, c: Clip, x: number) {
    const base = g.mode === "out" ? end(c) : c.start;
    const delta =
      snapTime(base + Math.round((x - g.x) * g.scale), g.ids) - base;
    if (g.mode === "in")
      return Math.max(
        -Math.min(c.start, c.sourceIn),
        Math.min(c.sourceOut - c.sourceIn - 1, delta),
      );
    if (g.mode === "out")
      return Math.max(
        c.sourceIn + 1 - c.sourceOut,
        Math.min(doc.assets[c.asset].samples - c.sourceOut, delta),
      );
    return Math.max(-g.minStart, delta);
  }

  function computeFadeSamples(g: Gesture, c: Clip, clientX: number) {
    const clipDur = Math.max(0, c.sourceOut - c.sourceIn);
    const deltaSamples = Math.round((clientX - g.x) * g.scale);
    if (g.mode === "fadeIn") {
      const maxFade = Math.max(0, clipDur - c.fadeOut);
      return Math.max(0, Math.min(maxFade, c.fadeIn + deltaSamples));
    }
    const maxFade = Math.max(0, clipDur - c.fadeIn);
    return Math.max(0, Math.min(maxFade, c.fadeOut - deltaSamples));
  }

  function move(e: PointerEvent, c: Clip) {
    const g = gesture.current;
    if (g?.id !== c.id) return;
    if (g.mode === "fadeIn" || g.mode === "fadeOut") {
      const fadeValue = computeFadeSamples(g, c, e.clientX);
      H({
        ids: g.ids,
        mode: g.mode,
        dx: 0,
        clientX: e.clientX,
        clientY: e.clientY,
        previewSample: fadeValue,
        fadeValue,
      });
      return;
    }
    const dx = displacement(g, c, e.clientX);
    const hoverTrack =
      g.mode === "move" && g.ids.length === 1
        ? document
            .elementFromPoint(e.clientX, e.clientY)
            ?.closest<HTMLElement>("[data-track]")?.dataset.track
        : undefined;
    const previewSample =
      g.mode === "out" ? end(c) + dx : Math.max(0, c.start + dx);
    H({
      ids: g.ids,
      mode: g.mode,
      dx,
      hoverTrack,
      clientX: e.clientX,
      clientY: e.clientY,
      previewSample,
    });
  }

  function up(e: PointerEvent, c: Clip) {
    const g = gesture.current;
    if (!g || g.id !== c.id) return;
    gesture.current = null;
    H(null);
    if (g.mode === "fadeIn" || g.mode === "fadeOut") {
      if (Math.abs(e.clientX - g.x) < 3) return;
      const nextVal = computeFadeSamples(g, c, e.clientX);
      const prevVal = g.mode === "fadeIn" ? c.fadeIn : c.fadeOut;
      if (nextVal !== prevVal) {
        void edit(
          [{ type: "clip", id: c.id, set: { [g.mode]: nextVal } }],
          g.revision,
        );
      }
      return;
    }
    const destination =
      g.mode === "move" && g.ids.length === 1
        ? document
            .elementFromPoint(e.clientX, e.clientY)
            ?.closest<HTMLElement>("[data-track]")?.dataset.track
        : undefined;
    if (
      Math.abs(e.clientX - g.x) < 3 &&
      (!destination || destination === c.track)
    ) {
      choose([c.id], c.id);
      return;
    }
    const dx = displacement(g, c, e.clientX);
    if (g.ids.length > 1) {
      if (dx)
        void edit([{ type: "clips.move", ids: g.ids, delta: dx }], g.revision);
      return;
    }
    const destTrack = destination
      ? doc.tracks.find((t) => t.id === destination)
      : undefined;
    const changes: Record<string, unknown> =
      g.mode === "in"
        ? { start: c.start + dx, sourceIn: c.sourceIn + dx }
        : g.mode === "out"
          ? { sourceOut: c.sourceOut + dx }
          : {
              start: c.start + dx,
              ...(destination ? { track: destination } : {}),
              ...(destination && destTrack?.role !== "bgm" && c.duck
                ? { duck: false }
                : {}),
            };
    void edit([{ type: "clip", id: c.id, set: changes }], g.revision);
  }

  const pxPerSec = RATE / scale;
  const scaleLabel =
    pxPerSec >= 1 ? `${Math.round(pxPerSec)} px/s` : `${pxPerSec.toFixed(1)} px/s`;

  const tool = (
    label: string,
    Icon: typeof Scissors,
    fn: () => void,
    active = false,
    disabled = false,
    titleOverride?: string,
  ) => (
    <button
      type="button"
      title={titleOverride ?? label}
      aria-label={label}
      className={"icon " + (active ? "active" : "")}
      disabled={disabled}
      onClick={fn}
    >
      <Icon size={16} aria-hidden="true" />
    </button>
  );

  const ghostTrackObj = ghost?.hoverTrack
    ? doc.tracks.find((t) => t.id === ghost.hoverTrack)
    : undefined;
  const assetDropTrackObj = assetDrop
    ? doc.tracks.find((t) => t.id === assetDrop.trackId)
    : undefined;

  return (
    <section
      className="timeline pane"
      style={{ "--row": rowHeight + "px" } as CSSProperties}
    >
      <div className="timeline-tools">
        <div className="section-title">
          <span className="status-dot aqua" />
          <h2>多轨时间轴</h2>
          <small>{doc.tracks.length} 轨</small>
          <button
            type="button"
            className="add-track"
            aria-label="添加音轨"
            onClick={() => manage("")}
          >
            <Plus size={15} aria-hidden="true" />
            音轨
          </button>
        </div>
        <i />
        {selectedIds.length > 1 && (
          <small className="selection-count">
            已选 {selectedIds.length} 段
          </small>
        )}
        <button
          type="button"
          className={"marquee-tool " + (marquee.armed ? "active" : "")}
          aria-label="框选"
          aria-pressed={marquee.armed}
          title="框选 · 可从轨道空白或片段上起拖"
          onClick={() => marquee.arm(!marquee.armed)}
        >
          <BoxSelect size={15} aria-hidden="true" />
          <span>框选</span>
        </button>
        {tool(
          "分割片段 (S)",
          Scissors,
          () => void edit([{ type: "split", id: selected, at: pos }]),
          false,
          !canSplit,
          canSplit
            ? "在播放头处分割当前选中片段 (S)"
            : "请选中单个片段并将播放头置于其内部（或右键片段直接分割）",
        )}
        <button
          type="button"
          className="gap-tool"
          title="在播放头插入空白，所有音轨同步后移"
          onClick={insertGap}
        >
          <BetweenHorizontalStart size={15} aria-hidden="true" />
          插入空白…
        </button>
        <button
          type="button"
          className={
            "asmr-tool" + (primary?.asmr?.enabled ? " active" : "")
          }
          title="打开 ASMR 专属优化、预设与触发音分析面板"
          aria-label="ASMR 优化"
          onClick={openAsmr}
        >
          <Sparkles size={14} aria-hidden="true" />
          <span className="asmr-tool-full">ASMR 优化</span>
          <span className="asmr-tool-short">ASMR</span>
        </button>
        {tool(
          "片段属性",
          SlidersHorizontal,
          inspect,
          false,
          selectedIds.length !== 1,
        )}
        {tool("吸附", Magnet, () => G(!snap), snap)}
        <i />
        {tool(
          "撤销",
          Undo2,
          () => void edit([{ type: "undo" }]),
          false,
          !doc.canUndo,
        )}
        {tool(
          "重做",
          Redo2,
          () => void edit([{ type: "redo" }]),
          false,
          !doc.canRedo,
        )}
        <span className="spacer" />
        {tool("缩小", ZoomOut, () => zoom(1))}
        <span className="scale-tag">{scaleLabel}</span>
        {tool("放大", ZoomIn, () => zoom(-1))}
        {tool("适配全片", Maximize2, fitAll)}
      </div>

      <div className="track-scroll" ref={scrollBox}>
        <div ref={box} className="timeline-body">
          <div className="track-labels">
            <div className="ruler-label">
              轨道 <span>混音控制</span>
            </div>
            {doc.tracks.map((t, i) => {
              const Icon = icons[t.role] ?? AudioLines;
              const audible = isTrackAudible(t, doc.tracks);
              return (
                <div
                  className={"track-label" + (!audible ? " track-muted" : "")}
                  data-track-header={t.id}
                  key={t.id}
                  style={
                    {
                      "--accent": t.color,
                      height: rowHeight * (layout.rows.get(t.id) ?? 1),
                    } as CSSProperties
                  }
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onTrackHeaderContextMenu(e, t, i);
                  }}
                >
                  <Icon size={15} aria-hidden="true" />
                  <button
                    type="button"
                    className="track-name"
                    title={"设置 " + t.name}
                    aria-label={"设置 " + t.name}
                    onClick={() => manage(t.id)}
                  >
                    <small>{String(i + 1).padStart(2, "0")}</small>
                    <strong>{t.name}</strong>
                  </button>
                  <button
                    type="button"
                    data-role="mute"
                    aria-label={t.name + " 静音"}
                    aria-pressed={t.muted}
                    title={t.name + " 静音 (M)"}
                    className={t.muted ? "sel" : ""}
                    onClick={() =>
                      void edit([
                        { type: "track", id: t.id, set: { muted: !t.muted } },
                      ])
                    }
                  >
                    M
                  </button>
                  <button
                    type="button"
                    data-role="solo"
                    aria-label={t.name + " 独奏"}
                    aria-pressed={t.solo}
                    title={t.name + " 独奏 (S)"}
                    className={t.solo ? "sel" : ""}
                    onClick={() =>
                      void edit([
                        { type: "track", id: t.id, set: { solo: !t.solo } },
                      ])
                    }
                  >
                    S
                  </button>
                  <TrackGain
                    name={t.name}
                    gain={t.gain}
                    revision={doc.revision}
                    commit={(value, revision) =>
                      edit(
                        [{ type: "track", id: t.id, set: { gain: value } }],
                        revision,
                      )
                    }
                  />
                </div>
              );
            })}
          </div>

          <div className="lanes" ref={lanesRef}>
            <div
              className="ruler"
              title="单击定位；拖动选择循环时段；右键更多选项"
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const at = sampleFromClientX(
                  e.clientX,
                  e.currentTarget.getBoundingClientRect().left,
                  true,
                );
                onRulerContextMenu(e, at, fitAll);
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                rulerStart.current = rulerSample(e);
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const a = rulerStart.current;
                if (a == null) return;
                const b = rulerSample(e);
                if (Math.abs(a - b) >= scale * 4)
                  setRulerDraft([Math.min(a, b), Math.max(a, b)]);
              }}
              onPointerUp={(e) => {
                const a = rulerStart.current;
                if (a == null) return;
                const b = rulerSample(e);
                rulerStart.current = null;
                setRulerDraft(null);
                if (Math.abs(b - a) >= scale * 4)
                  setRegion(Math.min(a, b), Math.max(a, b));
                else seek(b);
              }}
              onPointerCancel={() => {
                rulerStart.current = null;
                setRulerDraft(null);
              }}
            >
              {Array.from(
                { length: Math.ceil(span / (ticks * RATE)) + 1 },
                (_, i) => {
                  const at =
                    (Math.ceil(off / (RATE * ticks)) + i) * ticks * RATE;
                  return (
                    <span key={i} style={{ left: (at - off) / scale }}>
                      {clock(at, ticks < 1)}
                    </span>
                  );
                },
              )}
            </div>

            <div className="hits">
              {doc.tracks.map((t, trackIdx) => {
                const audible = isTrackAudible(t, doc.tracks);
                const isDropTarget =
                  (ghost?.mode === "move" &&
                    ghost.ids.length === 1 &&
                    ghost.hoverTrack === t.id) ||
                  assetDrop?.trackId === t.id;
                return (
                  <div
                    key={t.id}
                    className={
                      "lane" +
                      (marquee.armed ? " box-cursor" : "") +
                      (!audible ? " muted-lane" : "") +
                      (isDropTarget ? " drop-target" : "")
                    }
                    data-track={t.id}
                    style={{ height: rowHeight * (layout.rows.get(t.id) ?? 1) }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const at = sampleFromClientX(
                        e.clientX,
                        e.currentTarget.getBoundingClientRect().left,
                        false,
                      );
                      onLaneContextMenu(e, t, trackIdx, at);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      const at = sampleFromClientX(
                        e.clientX,
                        e.currentTarget.getBoundingClientRect().left,
                        false,
                      );
                      setAssetDrop({
                        trackId: t.id,
                        sample: at,
                        clientX: e.clientX,
                        clientY: e.clientY,
                      });
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                        setAssetDrop((prev) =>
                          prev?.trackId === t.id ? null : prev,
                        );
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setAssetDrop(null);
                      const a = e.dataTransfer.getData("asset");
                      if (a)
                        add(
                          a,
                          t.id,
                          sampleFromClientX(
                            e.clientX,
                            e.currentTarget.getBoundingClientRect().left,
                            false,
                          ),
                        );
                    }}
                    onPointerDownCapture={(e) => marquee.begin(e, t.id)}
                    onPointerMove={marquee.move}
                    onPointerUp={marquee.finish}
                    onPointerCancel={marquee.cancel}
                  >
                    {visible
                      .filter((c) => c.track === t.id)
                      .map((c) => {
                        const g = ghost?.ids.includes(c.id) ? ghost : null;
                        const isFadeGhost =
                          g?.mode === "fadeIn" || g?.mode === "fadeOut";
                        const left =
                          (c.start -
                            off +
                            (g && !isFadeGhost && g.mode !== "out" ? g.dx : 0)) /
                          scale;
                        const right =
                          (end(c) -
                            off +
                            (g && !isFadeGhost && g.mode !== "in" ? g.dx : 0)) /
                          scale;
                        const visLeft = Math.max(left, 0);
                        const visRight = Math.min(width, right);
                        const clipW = Math.max(3, visRight - visLeft);
                        const fullW = Math.max(1, right - left);
                        const localStart = left - visLeft;
                        const localEnd = right - visLeft;
                        const clipDur = Math.max(0, c.sourceOut - c.sourceIn);
                        const effFadeIn = Math.min(
                          clipDur,
                          Math.max(
                            0,
                            g?.mode === "fadeIn" && g.fadeValue !== undefined
                              ? g.fadeValue
                              : c.fadeIn,
                          ),
                        );
                        const effFadeOut = Math.min(
                          clipDur,
                          Math.max(
                            0,
                            g?.mode === "fadeOut" && g.fadeValue !== undefined
                              ? g.fadeValue
                              : c.fadeOut,
                          ),
                        );
                        const fadeInPx = Math.min(fullW, effFadeIn / scale);
                        const fadeOutPx = Math.min(fullW, effFadeOut / scale);
                        const fadeTitleParts: string[] = [];
                        if (effFadeIn > 0)
                          fadeTitleParts.push(
                            `淡入 ${(effFadeIn / RATE).toFixed(2)}s`,
                          );
                        if (effFadeOut > 0)
                          fadeTitleParts.push(
                            `淡出 ${(effFadeOut / RATE).toFixed(2)}s`,
                          );
                        const fadeBadgeTitle = fadeTitleParts.join(" · ");

                        const badges: {
                          text: string;
                          title?: string;
                          cls?: string;
                        }[] = [];
                        if (c.asmr?.enabled) {
                          const pName =
                            PRESET_LABELS[c.asmr.preset] ?? c.asmr.preset;
                          badges.push({
                            text: "ASMR",
                            cls: "badge-asmr",
                            title: `ASMR 优化已启用（${pName} · 降噪 ${c.asmr.denoiseDb}dB · 高通 ${c.asmr.highpassHz}Hz · ${c.asmr.targetLufs} LUFS · ${c.asmr.truePeakDb} dBTP）`,
                          });
                        }
                        if (c.gain !== 0) {
                          badges.push({
                            text: `${c.gain > 0 ? "+" : ""}${Number(c.gain.toFixed(1))}dB`,
                          });
                        }
                        if (c.duck) badges.push({ text: "闪避" });
                        if (c.denoise) badges.push({ text: "降噪" });
                        if (c.normalize) badges.push({ text: "标准化" });
                        if (effFadeIn > 0 || effFadeOut > 0) {
                          badges.push({ text: "淡化", title: fadeBadgeTitle });
                        }

                        const fadeInHandleLeft =
                          fadeInPx > 6
                            ? Math.max(6, Math.min(clipW - 17, fadeInPx - 5.5))
                            : 6;
                        const fadeOutHandleRight =
                          fadeOutPx > 6
                            ? Math.max(6, Math.min(clipW - 17, fadeOutPx - 5.5))
                            : 6;

                        return (
                          <div
                            role="button"
                            tabIndex={0}
                            aria-label={"片段 " + c.name}
                            aria-pressed={selectedIds.includes(c.id)}
                            data-id={c.id}
                            className={
                              "clip " +
                              (selectedIds.includes(c.id) ? "chosen" : "") +
                              (isFadeGhost ? " fading" : "")
                            }
                            style={
                              {
                                top:
                                  4 + (layout.band.get(c.id) ?? 0) * rowHeight,
                                height: rowHeight - 8,
                                bottom: "auto",
                                left: visLeft,
                                width: clipW,
                                "--accent": t.color,
                              } as CSSProperties
                            }
                            key={c.id}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const laneEl = e.currentTarget.closest<HTMLElement>(
                                ".lane",
                              );
                              const at = sampleFromClientX(
                                e.clientX,
                                (
                                  laneEl ?? e.currentTarget
                                ).getBoundingClientRect().left,
                                false,
                              );
                              const effectiveIds = selectedIds.includes(c.id)
                                ? selectedIds
                                : [c.id];
                              if (!selectedIds.includes(c.id)) {
                                choose([c.id], c.id);
                              }
                              onClipContextMenu(e, c, at, effectiveIds);
                            }}
                            onPointerDown={(e) => down(e, c, "move")}
                            onPointerMove={(e) => move(e, c)}
                            onPointerUp={(e) => up(e, c)}
                            onPointerCancel={() => {
                              gesture.current = null;
                              H(null);
                            }}
                            onDoubleClick={inspect}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                choose([c.id], c.id);
                                inspect();
                              }
                            }}
                          >
                            <span className="clip-head">
                              <em className="clip-title">{c.name}</em>
                              {clipW >= 54 && badges.length > 0 && (
                                <span className="clip-badges">
                                  {badges.map((b) => (
                                    <i
                                      key={b.text}
                                      className={b.cls}
                                      title={b.title}
                                    >
                                      {b.text}
                                    </i>
                                  ))}
                                </span>
                              )}
                            </span>
                            <ClipWave
                              clip={c.id}
                              asset={c.asset}
                              track={t.id}
                              color={t.color}
                              height={Math.max(1, rowHeight - 28)}
                              scale={scale}
                              sourceStart={Math.max(
                                0,
                                c.sourceIn +
                                  (g?.mode === "in" ? g.dx : 0) +
                                  Math.round(Math.max(0, -left) * scale),
                              )}
                              sourceStop={Math.min(
                                doc.assets[c.asset].samples,
                                c.sourceOut +
                                  (g?.mode === "out" ? g.dx : 0) -
                                  Math.round(Math.max(0, right - width) * scale),
                              )}
                            />
                            {c.asmrTags && c.asmrTags.length > 0 && (
                              <div
                                className="clip-asmr-tags"
                                data-asmr-tags-clip={c.id}
                              >
                                {c.asmrTags.map((tag) => {
                                  const rawStart =
                                    c.start +
                                    Math.round(tag.start * RATE) -
                                    c.sourceIn;
                                  const rawEnd =
                                    c.start +
                                    Math.round(tag.end * RATE) -
                                    c.sourceIn;
                                  const clampedStart = Math.max(
                                    c.start,
                                    rawStart,
                                  );
                                  const clampedEnd = Math.min(end(c), rawEnd);
                                  if (clampedEnd <= clampedStart) return null;
                                  const moveDx =
                                    g && !isFadeGhost && g.mode === "move"
                                      ? g.dx
                                      : 0;
                                  const tLeft =
                                    (clampedStart + moveDx - off) / scale -
                                    visLeft;
                                  const tRight =
                                    (clampedEnd + moveDx - off) / scale -
                                    visLeft;
                                  const segL = Math.max(0, tLeft);
                                  const segR = Math.min(clipW, tRight);
                                  if (segR <= segL) return null;
                                  const segW = Math.max(4, segR - segL);
                                  const confPct = Math.round(
                                    tag.confidence * 100,
                                  );
                                  const tip = `${tag.label} · 置信度 ${confPct}%${tag.needsReview ? "（建议人工复核）" : ""}${tag.note ? " · " + tag.note : ""}（点击定位播放头）`;
                                  return (
                                    <span
                                      key={tag.id}
                                      role="button"
                                      tabIndex={-1}
                                      data-asmr-tag={tag.category}
                                      className={
                                        "asmr-tag-bar cat-" + tag.category
                                      }
                                      style={{ left: segL, width: segW }}
                                      title={tip}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        choose([c.id], c.id);
                                        seek(clampedStart);
                                      }}
                                    />
                                  );
                                })}
                              </div>
                            )}
                            {(fadeInPx > 0.5 || fadeOutPx > 0.5) && (
                              <div className="clip-fades" aria-hidden="true">
                                {fadeInPx > 0.5 && localStart + fadeInPx > 0 && (
                                  <svg
                                    className="fade-overlay fade-in"
                                    data-fade-samples={effFadeIn}
                                    style={{
                                      left: localStart,
                                      width: fadeInPx,
                                    }}
                                    viewBox="0 0 100 100"
                                    preserveAspectRatio="none"
                                  >
                                    <path
                                      className="fade-shade"
                                      d="M 0 0 L 100 0 Q 32 18 0 100 Z"
                                    />
                                    <path
                                      className="fade-curve"
                                      d="M 0 100 Q 32 18 100 0"
                                      vectorEffect="non-scaling-stroke"
                                    />
                                  </svg>
                                )}
                                {fadeOutPx > 0.5 &&
                                  localEnd - fadeOutPx < clipW && (
                                    <svg
                                      className="fade-overlay fade-out"
                                      data-fade-samples={effFadeOut}
                                      style={{
                                        left: localEnd - fadeOutPx,
                                        width: fadeOutPx,
                                      }}
                                      viewBox="0 0 100 100"
                                      preserveAspectRatio="none"
                                    >
                                      <path
                                        className="fade-shade"
                                        d="M 0 0 L 100 0 L 100 100 Q 68 18 0 0 Z"
                                      />
                                      <path
                                        className="fade-curve"
                                        d="M 0 0 Q 68 18 100 100"
                                        vectorEffect="non-scaling-stroke"
                                      />
                                    </svg>
                                  )}
                              </div>
                            )}
                            {left >= 0 && clipW >= 28 && (
                              <b
                                className={
                                  "fade-handle in" +
                                  (effFadeIn > 0 ? " has-fade" : "") +
                                  (g?.mode === "fadeIn" ? " dragging" : "")
                                }
                                style={{ left: fadeInHandleLeft }}
                                title={
                                  effFadeIn > 0
                                    ? `淡入 ${(effFadeIn / RATE).toFixed(2)}s（拖动调整，双击归零）`
                                    : "向右拖动添加淡入"
                                }
                                onPointerDown={(e) => down(e, c, "fadeIn")}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  if (c.fadeIn > 0) {
                                    void edit([
                                      {
                                        type: "clip",
                                        id: c.id,
                                        set: { fadeIn: 0 },
                                      },
                                    ]);
                                  }
                                }}
                              />
                            )}
                            {right <= width && clipW >= 28 && (
                              <b
                                className={
                                  "fade-handle out" +
                                  (effFadeOut > 0 ? " has-fade" : "") +
                                  (g?.mode === "fadeOut" ? " dragging" : "")
                                }
                                style={{ right: fadeOutHandleRight }}
                                title={
                                  effFadeOut > 0
                                    ? `淡出 ${(effFadeOut / RATE).toFixed(2)}s（拖动调整，双击归零）`
                                    : "向左拖动添加淡出"
                                }
                                onPointerDown={(e) => down(e, c, "fadeOut")}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  if (c.fadeOut > 0) {
                                    void edit([
                                      {
                                        type: "clip",
                                        id: c.id,
                                        set: { fadeOut: 0 },
                                      },
                                    ]);
                                  }
                                }}
                              />
                            )}
                            {left >= 0 && clipW >= 20 && (
                              <b
                                className="handle in"
                                title="裁剪入点"
                                onPointerDown={(e) => down(e, c, "in")}
                              />
                            )}
                            {right <= width && clipW >= 20 && (
                              <b
                                className="handle out"
                                title="裁剪出点"
                                onPointerDown={(e) => down(e, c, "out")}
                              />
                            )}
                          </div>
                        );
                      })}
                    {assetDrop?.trackId === t.id && (
                      <div
                        className="drop-guide"
                        style={{
                          left: Math.max(0, (assetDrop.sample - off) / scale),
                        }}
                      />
                    )}
                    {marquee.bounds?.track === t.id && (
                      <div
                        className="marquee-rect"
                        style={{
                          left: marquee.bounds.left,
                          top: marquee.bounds.top,
                          width: marquee.bounds.width,
                          height: marquee.bounds.height,
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {region && (
              <div
                className="loop-band"
                style={{
                  left: Math.max(0, (region[0] - off) / scale),
                  width: Math.max(
                    0,
                    (Math.min(off + span, region[1]) -
                      Math.max(off, region[0])) /
                      scale,
                  ),
                }}
              />
            )}
            <div className="playhead" style={{ left: (pos - off) / scale }} />
          </div>
        </div>
      </div>

      <div className="panstrip">
        <span>时间导航</span>
        <input
          aria-label="时间轴滚动"
          type="range"
          min="0"
          max={Math.max(1, maxOff)}
          value={off}
          onChange={(e) => O(+e.target.value)}
        />
        <small>
          {clock(off, false)} – {clock(Math.min(off + span, len), false)}
        </small>
      </div>

      {ghost && (
        <div
          className="drag-tooltip"
          style={{
            left: Math.min(window.innerWidth - 180, ghost.clientX + 14),
            top: Math.max(10, ghost.clientY - 30),
          }}
        >
          {ghost.mode === "fadeIn"
            ? `淡入 ${((ghost.fadeValue ?? 0) / RATE).toFixed(2)}s`
            : ghost.mode === "fadeOut"
              ? `淡出 ${((ghost.fadeValue ?? 0) / RATE).toFixed(2)}s`
              : `${clock(ghost.previewSample)}${ghostTrackObj ? ` · ${ghostTrackObj.name}` : ""}`}
        </div>
      )}
      {assetDrop && (
        <div
          className="drag-tooltip"
          style={{
            left: Math.min(window.innerWidth - 180, assetDrop.clientX + 14),
            top: Math.max(10, assetDrop.clientY - 30),
          }}
        >
          {clock(assetDrop.sample)}
          {assetDropTrackObj ? ` · ${assetDropTrackObj.name}` : ""}
        </div>
      )}
    </section>
  );
}
