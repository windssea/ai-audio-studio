import {
  useEffect,
  useMemo,
  useState,
  useRef,
  PointerEvent,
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
} from "lucide-react";
import { Clip, Doc, RATE, Op, end, duration, clock } from "./types";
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
  select: (id: string) => void;
  seek: (s: number) => void;
  edit: (ops: Op[], rev?: number) => Promise<void>;
  inspect: () => void;
  insertGap: () => void;
  add: (asset: string, track: string, start: number) => void;
  loop: [number, number] | null;
};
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
  return (
    <input
      aria-label={name + " 音量"}
      type="range"
      min="-96"
      max="24"
      step="1"
      value={draft ?? gain}
      title={(draft ?? gain) + " dB"}
      onPointerDown={begin}
      onKeyDown={begin}
      onChange={(e) => setDraft(+e.target.value)}
      onPointerUp={(e) => void finish(+e.currentTarget.value)}
      onKeyUp={(e) => void finish(+e.currentTarget.value)}
      onBlur={(e) => void finish(+e.currentTarget.value)}
      onPointerCancel={() => {
        gestureRevision.current = null;
        setDraft(null);
      }}
    />
  );
}
export default function Timeline({
  setRegion,
  manage,
  doc,
  pos,
  selected,
  select,
  seek,
  edit,
  inspect,
  insertGap,
  add,
  loop,
}: Props) {
  const [scale, S] = useState(768),
    [offset, O] = useState(0),
    [snap, G] = useState(true),
    [width, W] = useState(1000);
  const [multiple, setMultiple] = useState<string[]>([]);
  const primary = doc.clips.find((c) => c.id === selected);
  const selectedIds = primary
    ? multiple.includes(selected)
      ? multiple.filter((id) =>
          doc.clips.some((c) => c.id === id && c.track === primary.track),
        )
      : [selected]
    : [];
  const [ghost, H] = useState<{
    ids: string[];
    dx: number;
    mode: string;
  } | null>(null);
  const box = useRef<HTMLDivElement>(null);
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
  function choose(ids: string[], lead: string) {
    setMultiple(ids);
    select(lead);
  }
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
  const len = duration(doc),
    span = width * scale,
    maxOff = Math.max(0, len + RATE - span);
  const off = Math.min(offset, maxOff);
  const marquee = useMarquee(choose, seek, off, scale, len);
  const rulerStart = useRef<number | null>(null);
  const [rulerDraft, setRulerDraft] = useState<[number, number] | null>(null);
  const region = rulerDraft ?? loop;
  function rulerSample(e: PointerEvent<HTMLDivElement>) {
    return Math.max(
      0,
      Math.min(
        len,
        Math.round(
          off +
            (e.clientX - e.currentTarget.getBoundingClientRect().left) * scale,
        ),
      ),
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
  function move(e: PointerEvent, c: Clip) {
    const g = gesture.current;
    if (g?.id === c.id)
      H({ ids: g.ids, mode: g.mode, dx: displacement(g, c, e.clientX) });
  }
  function up(e: PointerEvent, c: Clip) {
    const g = gesture.current;
    if (!g || g.id !== c.id) return;
    gesture.current = null;
    H(null);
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
    const changes =
      g.mode === "in"
        ? { start: c.start + dx, sourceIn: c.sourceIn + dx }
        : g.mode === "out"
          ? { sourceOut: c.sourceOut + dx }
          : {
              start: c.start + dx,
              ...(destination ? { track: destination } : {}),
            };
    void edit([{ type: "clip", id: c.id, set: changes }], g.revision);
  }
  function zoom(direction: number) {
    const next =
      scales[
        Math.max(
          0,
          Math.min(scales.length - 1, scales.indexOf(scale) + direction),
        )
      ];
    O(Math.max(0, Math.round(pos - ((pos - off) / scale) * next)));
    S(next);
  }
  const tool = (
    label: string,
    Icon: typeof Scissors,
    fn: () => void,
    active = false,
    disabled = false,
  ) => (
    <button
      title={label}
      aria-label={label}
      className={"icon " + (active ? "active" : "")}
      disabled={disabled}
      onClick={fn}
    >
      <Icon size={16} />
    </button>
  );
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
            className="add-track"
            aria-label="添加音轨"
            onClick={() => manage("")}
          >
            <Plus size={15} />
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
          className={"marquee-tool " + (marquee.armed ? "active" : "")}
          aria-label="框选"
          aria-pressed={marquee.armed}
          title="框选 · 可从轨道空白或片段上起拖"
          onClick={() => marquee.arm(!marquee.armed)}
        >
          <BoxSelect size={15} />
          <span>框选</span>
        </button>
        {tool(
          "分割片段 (S)",
          Scissors,
          () => void edit([{ type: "split", id: selected, at: pos }]),
          false,
          !selected,
        )}
        <button
          className="gap-tool"
          title="在播放头插入空白，所有音轨同步后移"
          onClick={insertGap}
        >
          <BetweenHorizontalStart size={15} />
          插入空白…
        </button>
        {tool("片段属性", SlidersHorizontal, inspect, false, !selected)}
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
        <span className="scale-tag">{Math.round(RATE / scale)} px/s</span>
        {tool("放大", ZoomIn, () => zoom(-1))}
        {tool("适配全片", Maximize2, () => {
          S(scales.find((v) => v * width >= len) ?? scales.at(-1)!);
          O(0);
        })}
      </div>
      <div className="track-scroll" ref={scrollBox}>
        <div ref={box} className="timeline-body">
          <div className="track-labels">
            <div className="ruler-label">
              轨道 <span>混音控制</span>
            </div>
            {doc.tracks.map((t, i) => {
              const Icon = icons[t.role] ?? AudioLines;
              return (
                <div
                  className="track-label"
                  key={t.id}
                  style={
                    {
                      "--accent": t.color,
                      height: rowHeight * (layout.rows.get(t.id) ?? 1),
                    } as CSSProperties
                  }
                >
                  <Icon size={16} />
                  <button
                    className="track-name"
                    title={"设置 " + t.name}
                    aria-label={"设置 " + t.name}
                    onClick={() => manage(t.id)}
                  >
                    <small>{String(i + 1).padStart(2, "0")}</small>
                    <strong>{t.name}</strong>
                  </button>
                  <button
                    aria-label={t.name + " 静音"}
                    title={t.name + " 静音"}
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
                    aria-label={t.name + " 独奏"}
                    title={t.name + " 独奏"}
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
          <div className="lanes">
            <div
              className="ruler"
              title="单击定位；拖动选择循环时段"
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
              {doc.tracks.map((t) => (
                <div
                  key={t.id}
                  className={"lane" + (marquee.armed ? " box-cursor" : "")}
                  data-track={t.id}
                  style={{ height: rowHeight * (layout.rows.get(t.id) ?? 1) }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const a = e.dataTransfer.getData("asset");
                    if (a)
                      add(
                        a,
                        t.id,
                        Math.max(
                          0,
                          Math.round(
                            off +
                              (e.clientX -
                                e.currentTarget.getBoundingClientRect().left) *
                                scale,
                          ),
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
                      const left =
                          (c.start - off + (g && g.mode !== "out" ? g.dx : 0)) /
                          scale,
                        right =
                          (end(c) - off + (g && g.mode !== "in" ? g.dx : 0)) /
                          scale;
                      return (
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label={"片段 " + c.name}
                          aria-pressed={selectedIds.includes(c.id)}
                          data-id={c.id}
                          className={
                            "clip " +
                            (selectedIds.includes(c.id) ? "chosen" : "")
                          }
                          style={
                            {
                              top: 4 + (layout.band.get(c.id) ?? 0) * rowHeight,
                              height: rowHeight - 8,
                              bottom: "auto",
                              left: Math.max(left, 0),
                              width: Math.max(
                                3,
                                Math.min(width, right) - Math.max(left, 0),
                              ),
                              "--accent": t.color,
                            } as CSSProperties
                          }
                          key={c.id}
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
                              select(c.id);
                              inspect();
                            }
                          }}
                        >
                          <span>{c.name}</span>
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
                          {left >= 0 && (
                            <b
                              className="handle in"
                              title="裁剪入点"
                              onPointerDown={(e) => down(e, c, "in")}
                            />
                          )}
                          {right <= width && (
                            <b
                              className="handle out"
                              title="裁剪出点"
                              onPointerDown={(e) => down(e, c, "out")}
                            />
                          )}
                        </div>
                      );
                    })}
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
              ))}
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
    </section>
  );
}
