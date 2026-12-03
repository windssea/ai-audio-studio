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
  SkipBack,
  Rewind,
  FastForward,
  Repeat2,
  Layers3,
  Focus,
  Volume2,
  Info,
  ListMusic,
  Keyboard,
  X,
} from "lucide-react";
import { Asset, Doc, Op, RATE, Settings, api, clock, duration } from "./types";
import { Dialogs } from "./Dialogs";
import Timeline from "./Timeline";
import { Transport } from "./player";
import { TrackDialog } from "./TrackDialog";
import { Meter } from "./Meter";
import "./studio.css";
function App() {
  const [doc, D] = useState<Doc | null>(null),
    [assets, A] = useState<Asset[]>([]),
    [settings, Config] = useState<Settings | null>(null),
    [fatal, Fail] = useState("");
  const [pid, PID] = useState(""),
    [online, Online] = useState(false),
    [dialog, Modal] = useState(""),
    [selected, Select] = useState(""),
    [assetKey, AssetKey] = useState(""),
    [filter, Filter] = useState(""),
    [tab, Tab] = useState("全部");
  const [pos, Pos] = useState(0),
    [state, State] = useState("暂停"),
    [original, Original] = useState(false),
    [loop, Loop] = useState(false),
    [loopA, LA] = useState(0),
    [loopB, LB] = useState(4 * RATE),
    [range, Range] = useState(false);
  const [drawer, Drawer] = useState(
    () => localStorage.getItem("studio-library-open") === "yes",
  );
  function toggleLibrary() {
    const next = !drawer;
    Drawer(next);
    localStorage.setItem("studio-library-open", next ? "yes" : "no");
  }
  const [notice, Notice] = useState("");
  const transport = useRef(new Transport()).current,
    live = useRef<Doc | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chip = assets.find((a) => a.id === assetKey),
    clip = doc?.clips.find((c) => c.id === selected);
  const length = doc ? duration(doc) : 0,
    bounds: [number, number] | null =
      loop && loopB > loopA && loopA < length
        ? [loopA, Math.min(length, loopB)]
        : null;
  const [trackDialog, TrackModal] = useState<string | null>(null);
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
    live.current = d;
    D(d);
    PID(d.id);
    localStorage.setItem("studio-project", d.id);
    const projectUrl = new URL(location.href);
    projectUrl.searchParams.set("project", d.id);
    history.replaceState(null, "", projectUrl);
    Select(
      d.clips.find(
        (c) => d.tracks.find((t) => t.id === c.track)?.role === "dialogue",
      )?.id ??
        d.clips[0]?.id ??
        "",
    );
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
    Promise.all([
      api<{ id: string; name: string }[]>("/api/projects"),
      refresh(),
      api<Settings>("/api/settings"),
    ])
      .then(async ([projects, , s]) => {
        Config(s);
        const id =
          projects.find(
            (p) => p.id === new URLSearchParams(location.search).get("project"),
          )?.id ??
          projects.find((p) => p.id === localStorage.getItem("studio-project"))
            ?.id ??
          projects
            .slice()
            .reverse()
            .find((p) => p.name === "信号花园 · 声音编排")?.id ??
          projects[0]?.id;
        open(
          id
            ? await api<Doc>("/api/projects/" + id)
            : await api<Doc>("/api/projects", { name: "未命名工程" }),
        );
      })
      .catch((e) => Fail(e.message));
    return () => transport.stop();
  }, []);
  useEffect(() => {
    if (!pid) return;
    let ws: WebSocket | undefined,
      stale = false,
      retry: ReturnType<typeof setTimeout>;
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
  function start(at: number) {
    if (doc)
      void transport.play(doc, at, bounds, original ? (clip?.id ?? "") : "");
  }
  function seek(sample: number) {
    sample = Math.max(0, Math.min(length, Math.round(sample)));
    if (transport.active) start(sample);
    else transport.seek(sample);
  }
  function toggle() {
    if (transport.active) transport.stop();
    else start(pos);
  }
  useEffect(() => {
    if (transport.active) start(transport.position);
  }, [doc?.revision, original, original ? selected : "", loop, loopA, loopB]);
  async function commit(ops: Op[], rev?: number) {
    if (!doc) return;
    try {
      const d = await api<Doc>("/api/projects/" + doc.id + "/ops", {
        revision: rev ?? doc.revision,
        ops,
      });
      if (live.current?.id === d.id) apply(d);
    } catch (e) {
      note((e as Error).message);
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
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        dialog ||
        range ||
        (e.target as HTMLElement).closest(
          "input,textarea,select,[contenteditable]",
        )
      )
        return;
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        toggle();
      } else if (k === "s" && !e.ctrlKey && clip) {
        void edit([{ type: "split", id: clip.id, at: pos }]);
      } else if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(k)) {
        e.preventDefault();
        void edit([{ type: k === "y" || e.shiftKey ? "redo" : "undo" }]);
      } else if (k === "arrowright" || k === "arrowleft") {
        e.preventDefault();
        seek(pos + (k === "arrowright" ? 1 : -1) * RATE);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  if (!doc || !settings)
    return (
      <main className="loading">
        <AudioLines size={40} />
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
      title={name}
      aria-label={name}
      className={"icon " + (on ? "active" : "")}
      onClick={cb}
    >
      <Icon size={17} />
    </button>
  );
  return (
    <main className="studio" data-pos={pos}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <AudioLines size={24} />
          </div>
          <h1>
            AI Audio <b>Studio</b>
          </h1>
        </div>
        <span className="separator" />
        <button className="project-btn" onClick={() => Modal("projects")}>
          <FolderOpen size={15} />
          <span>{doc.name}</span>
          <ChevronDown size={14} />
        </button>
        <span className="spacer" />
        <span className="sync" title={doc.lastEdit}>
          <i className={"status-dot " + (online ? "aqua" : "")} />
          {online ? "已同步" : "连接中"} <em>r{doc.revision}</em>
        </span>
        <button
          className="icon"
          title="工作台设置"
          aria-label="工作台设置"
          onClick={() => Modal("settings")}
        >
          <Settings2 size={18} />
        </button>
        <button className="primary export" onClick={() => Modal("export")}>
          <Download size={16} />
          导出
        </button>
      </header>
      <div className={"upper" + (drawer ? " drawer" : "")}>
        <section className="pane library">
          <header className="library-bar">
            <button
              className="drawer-control"
              aria-label="素材库"
              aria-expanded={drawer}
              onClick={toggleLibrary}
            >
              <ChevronDown size={15} />
              <Layers3 size={15} />
              <strong>素材库</strong>
              <small>{assets.length}</small>
            </button>
            <button onClick={() => Modal("import")}>
              <Plus size={14} />
              导入素材
            </button>
            {drawer && (
              <button onClick={() => Modal("search")}>
                <ListMusic size={14} />
                找音效
              </button>
            )}
            <span className="spacer" />
            {drawer && chip && (
              <button onClick={() => Modal("asset")}>
                <Info size={13} />
                素材信息
              </button>
            )}
          </header>
          <div className="library-content" hidden={!drawer}>
            <div className="filter">
              <Search size={14} />
              <input
                placeholder="筛选素材…"
                aria-label="筛选素材"
                value={filter}
                onChange={(e) => Filter(e.target.value)}
              />
            </div>
            <div className="tabs">
              {["全部", "内置音效", "已导入"].map((k) => (
                <button
                  key={k}
                  className={tab === k ? "on" : ""}
                  onClick={() => Tab(k)}
                >
                  {k}
                </button>
              ))}
            </div>
            <div className="asset-list">
              {filtered.map((a) => (
                <div
                  key={a.id}
                  tabIndex={0}
                  role="button"
                  aria-label={"素材 " + a.name}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("asset", a.id)}
                  className={"asset " + (assetKey === a.id ? "chosen" : "")}
                  onClick={() => AssetKey(a.id)}
                  onDoubleClick={() => chooseAdd(a)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") chooseAdd(a);
                  }}
                >
                  <span className="asset-icon">
                    <AudioLines size={18} />
                  </span>
                  <span className="asset-txt">
                    <strong>{a.name}</strong>
                    <small>
                      {a.format} <i /> {clock(a.samples, false)}
                    </small>
                  </span>
                  <button
                    className="asset-add"
                    title={"添加 " + a.name}
                    aria-label={"添加 " + a.name}
                    onClick={(e) => {
                      e.stopPropagation();
                      chooseAdd(a);
                    }}
                  >
                    <Plus size={15} />
                  </button>
                </div>
              ))}
              {!filtered.length && <p className="hint">没有匹配的素材</p>}
            </div>
          </div>
        </section>
        <section className="edit-workspace">
          <div className="transport-bar">
            <div className="clock-block">
              <span className="clock">
                {clock(pos)} <small>/ {clock(length)}</small>
              </span>
              <button
                className={"listen " + (original ? "on" : "")}
                title="切换选中片段原声与混音"
                disabled={!clip}
                onClick={() => Original(!original)}
              >
                <Headphones size={14} />
                {original ? "片段原声" : "工程混音"}
              </button>
            </div>
            <div className="transport">
              <div>
                {sendButton("回到开始", SkipBack, () => seek(0))}
                {sendButton("后退一秒", Rewind, () => seek(pos - RATE))}
                <button
                  aria-label={state === "暂停" ? "播放" : "暂停"}
                  className="play"
                  onClick={toggle}
                >
                  {state === "暂停" ? (
                    <Play fill="currentColor" size={19} />
                  ) : (
                    <Pause size={18} />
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
              <button className="range-button" onClick={() => Range(!range)}>
                <Focus size={14} />
                选区
              </button>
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
            selected={selected}
            select={Select}
            seek={seek}
            edit={edit}
            inspect={() => Modal("inspect")}
            insertGap={() => {
              transport.stop();
              seek(pos);
              Modal("gap");
            }}
            loop={bounds}
            add={(asset, track, start) =>
              void edit([{ type: "add", asset, track, start }])
            }
          />
        </section>
      </div>
      {trackDialog !== null && (
        <TrackDialog
          doc={doc}
          track={doc.tracks.find((t) => t.id === trackDialog)}
          close={() => TrackModal(null)}
          commit={commit}
        />
      )}
      <footer className="statusbar">
        <span>
          <span className="status-dot aqua" />
          {state === "暂停" ? "就绪" : state}
        </span>
        <span>
          <Volume2 size={13} />
          48 kHz / 立体声
        </span>
        <span>{doc.clips.length} 个片段</span>
        <span className="spacer" />
        <span>
          <Keyboard size={13} />
          空格 播放　 S 分割　 Ctrl Z 撤销
        </span>
      </footer>
      {notice && (
        <div role="status" className="toast">
          <Info size={16} />
          {notice}
          <button aria-label="关闭提示" onClick={() => Notice("")}>
            <X size={13} />
          </button>
        </div>
      )}
      {range && (
        <div className="scrim">
          <section className="dialog short" role="dialog" aria-label="循环选区">
            <header>
              <h2>循环选区</h2>
              <button onClick={() => Range(false)} aria-label="关闭">
                <X size={16} />
              </button>
            </header>
            <form
              className="dialog-body"
              onSubmit={(e) => {
                e.preventDefault();
                const v = new FormData(e.currentTarget);
                const a = Math.round(Number(v.get("a")) * RATE),
                  b = Math.round(Number(v.get("b")) * RATE);
                if (!(a >= 0 && a < b && b <= length)) {
                  note("选区须位于工程时长内");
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
                    name="a"
                    type="number"
                    step=".001"
                    defaultValue={loopA / RATE}
                  />
                </label>
                <label>
                  循环出点（秒）
                  <input
                    required
                    name="b"
                    type="number"
                    step=".001"
                    defaultValue={loopB / RATE}
                  />
                </label>
              </div>
              <button className="primary">设置循环</button>
            </form>
          </section>
        </div>
      )}
      {dialog && (
        <Dialogs
          position={pos}
          key={dialog}
          type={dialog}
          doc={doc}
          clip={clip}
          settings={settings}
          close={() => Modal("")}
          edit={commit}
          refresh={refresh}
          open={open}
          notify={note}
          config={Config}
          asset={chip}
          afterImport={inLibrary}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
