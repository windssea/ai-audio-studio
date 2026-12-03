import { useEffect, useState, FormEvent } from "react";
import {
  Download,
  LoaderCircle,
  FolderOpen,
  Search,
  Plus,
  ExternalLink,
  Check,
  AlertTriangle,
  RefreshCw,
  Pencil,
} from "lucide-react";
import {
  ApiError,
  api,
  Asset,
  Clip,
  Doc,
  Op,
  RATE,
  Settings,
  clock,
  duration,
  effectiveClipFades,
  formatSec3,
  formatTimecode,
  isTrackAudible,
  parseTimeToSamples,
  sec,
} from "./types";
import { ModalShell } from "./ModalShell";

type Props = {
  position: number;
  type: string;
  doc: Doc;
  clip?: Clip;
  settings: Settings;
  close: () => void;
  edit: (
    ops: Op[],
    revision?: number,
    opts?: { silent?: boolean },
  ) => Promise<void>;
  refresh: () => Promise<void>;
  open: (d: Doc) => void;
  notify: (s: string) => void;
  config: (s: Settings) => void;
  asset?: Asset;
  afterImport: (a: Asset) => void;
  gapTrackId?: string | null;
};

export function Dialogs(p: Props) {
  const [transcript, setTranscript] = useState("");
  const [busy, B] = useState(false);
  const [error, E] = useState("");
  const [rows, L] = useState<Record<string, any>[]>([]);
  const [baseRev, setBaseRev] = useState(p.doc.revision);
  const [retryFn, setRetryFn] = useState<((rev: number) => Promise<void>) | null>(
    null,
  );
  const [format, F] = useState("wav");
  const [job, J] = useState<Record<string, string> | null>(null);
  const [provider, P] = useState("本地");
  const [term, Q] = useState("");
  const [queryResult, QR] = useState(false);
  const [projectName, PN] = useState("");
  const [renameDraft, setRenameDraft] = useState(p.doc.name);
  const [path, Path] = useState("");
  const [selectedTrack, T] = useState(
    p.clip?.track ?? p.doc.tracks[0]?.id ?? "",
  );
  const [gapScope, setGapScope] = useState<"all" | "track">(() =>
    p.gapTrackId && p.doc.tracks.some((t) => t.id === p.gapTrackId)
      ? "track"
      : "all",
  );
  const [gapTargetTrack, setGapTargetTrack] = useState(
    () =>
      (p.gapTrackId && p.doc.tracks.some((t) => t.id === p.gapTrackId)
        ? p.gapTrackId
        : p.clip?.track ?? p.doc.tracks[0]?.id ?? ""),
  );
  const [gapTrackNotice, setGapTrackNotice] = useState("");
  const [clipDuck, setClipDuck] = useState(!!p.clip?.duck);
  const [target, A] = useState(p.asset?.id ?? "");
  const [library, Lib] = useState<Asset[]>([]);
  const [localBase, LB] = useState("");
  const [credit, Credit] = useState({
    creator: "",
    license: "",
    source: "",
    licenseUrl: "",
  });

  // Track initial clip formatted strings so unmodified time inputs preserve exact samples
  const [initialClipTimes] = useState(() => {
    if (!p.clip) return null;
    const eff = effectiveClipFades(p.clip);
    return {
      start: formatTimecode(p.clip.start),
      sourceIn: formatTimecode(p.clip.sourceIn),
      sourceOut: formatTimecode(p.clip.sourceOut),
      fadeIn: formatSec3(eff.fadeIn),
      fadeOut: formatSec3(eff.fadeOut),
      effFadeIn: eff.fadeIn,
      effFadeOut: eff.fadeOut,
    };
  });

  useEffect(() => {
    if (p.type !== "gap" || gapScope !== "track") return;
    if (p.doc.tracks.some((t) => t.id === gapTargetTrack)) return;
    if (p.doc.tracks.length > 0) {
      const fallback = p.doc.tracks[0];
      setGapTargetTrack(fallback.id);
      setGapTrackNotice(
        `原目标音轨已在外部被删除，已自动回退至「${fallback.name}」`,
      );
    } else {
      setGapScope("all");
      setGapTargetTrack("");
      setGapTrackNotice("工程已无音轨，已自动切换至全部音轨范围");
    }
  }, [p.type, gapScope, gapTargetTrack, p.doc.tracks]);

  useEffect(() => {
    if (p.type !== "inspect" || !p.clip) return;
    if (!p.doc.tracks.some((t) => t.id === selectedTrack)) {
      T(
        p.doc.tracks.some((t) => t.id === p.clip!.track)
          ? p.clip.track
          : (p.doc.tracks[0]?.id ?? ""),
      );
    }
  }, [p.type, p.clip, selectedTrack, p.doc.tracks]);

  const attribution = Object.fromEntries(
    Object.entries(credit).filter(([, v]) => v.trim()),
  );

  const liveRev = p.doc.revision;

  const wrap = async (
    fn: (revToUse: number) => Promise<void>,
    revOverride?: number,
  ) => {
    const usedRev = revOverride ?? baseRev;
    E("");
    setRetryFn(null);
    B(true);
    try {
      await fn(usedRev);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setRetryFn(() => fn);
      }
      E(e instanceof Error ? e.message : String(e));
    } finally {
      B(false);
    }
  };

  useEffect(() => {
    if (p.type === "projects") {
      setRenameDraft(p.doc.name);
      api<Record<string, any>[]>("/api/projects")
        .then(L)
        .catch((e) => E(e.message));
    }
    if (p.type === "add") {
      api<Asset[]>("/api/assets")
        .then(Lib)
        .catch((e) => E(e.message));
    }
  }, [p.type, p.doc.name]);

  const skill = <T,>(name: string, payload: object, revision = baseRev) =>
    api<T>("/api/projects/" + p.doc.id + "/skills/" + name, {
      revision,
      ...payload,
    });

  const form = (e: FormEvent<HTMLFormElement>) =>
    Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<
      string,
      string
    >;

  const titles: Record<string, string> = {
    import: "导入素材",
    projects: "工程管理",
    settings: "工作台设置",
    inspect: "片段属性",
    search: "搜索与匹配音效",
    export: "渲染与导出",
    loop: "循环选区",
    gap: "插入空白",
    asset: "素材信息",
    add: "放入时间轴",
  };

  const c = p.clip;
  const clipTrackObj = p.doc.tracks.find((t) => t.id === selectedTrack);
  const clipIsBgm = clipTrackObj?.role === "bgm";

  const numberField = (
    key: string,
    label: string,
    value: number,
    step = "0.001",
  ) => (
    <label key={key}>
      {label}
      <input
        name={key}
        type="number"
        defaultValue={value}
        step={step}
        required
      />
    </label>
  );

  const timeField = (
    key: string,
    label: string,
    defaultValue: string,
    required = true,
    placeholder = "MM:SS.mmm 或秒",
  ) => (
    <label key={key}>
      {label}
      <input
        name={key}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        defaultValue={defaultValue}
        placeholder={placeholder}
        required={required}
      />
    </label>
  );

  const files = async (list: FileList | null) => {
    if (!list) return;
    await wrap(async () => {
      for (const file of Array.from(list)) {
        const data = new FormData();
        data.append("file", file);
        data.append("credit", JSON.stringify(attribution));
        const r = await fetch("/api/assets/upload", {
          method: "POST",
          body: data,
        });
        const a = await r.json();
        if (!r.ok) throw Error(a.detail);
        p.afterImport(a);
      }
      await p.refresh();
      p.notify("素材已导入");
      p.close();
    });
  };

  // Export guardrail computation
  const totalSamples = duration(p.doc);
  const mutedTracks = p.doc.tracks.filter((t) => t.muted);
  const soloTracks = p.doc.tracks.filter((t) => t.solo);
  const audibleTracks = p.doc.tracks.filter((t) =>
    isTrackAudible(t, p.doc.tracks),
  );
  const silentTracks = p.doc.tracks.filter(
    (t) => !isTrackAudible(t, p.doc.tracks),
  );
  const hasMixGuardWarning = mutedTracks.length > 0 || soloTracks.length > 0;

  return (
    <ModalShell
      title={titles[p.type] ?? ""}
      close={p.close}
      short={p.type === "gap"}
    >
      <div className="dialog-body">
        {liveRev > baseRev &&
          !retryFn &&
          ["gap", "add", "inspect"].includes(p.type) && (
            <div className="rev-banner">
              <span>外部已同步至最新版本 r{liveRev}</span>
              <button type="button" onClick={() => setBaseRev(liveRev)}>
                采用最新 r{liveRev}
              </button>
            </div>
          )}

        {p.type === "gap" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const secs = Number(form(e).seconds);
              const gapSamples = Math.round(secs * RATE);
              void wrap(async (rev) => {
                if (!Number.isSafeInteger(gapSamples) || gapSamples < 1)
                  throw Error("请输入正秒数，取整后须至少为一个采样");
                if (gapScope === "track" && !gapTargetTrack)
                  throw Error("请选择目标音轨");
                const op: Op =
                  gapScope === "track"
                    ? {
                        type: "insert-gap",
                        at: p.position,
                        duration: gapSamples,
                        track: gapTargetTrack,
                      }
                    : {
                        type: "insert-gap",
                        at: p.position,
                        duration: gapSamples,
                      };
                await p.edit([op], rev, { silent: true });
                p.close();
              });
            }}
          >
            <div className="gap-scope">
              <span className="gap-scope-label">作用范围</span>
              <div
                className="scope-switch"
                role="radiogroup"
                aria-label="插入空白作用范围"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={gapScope === "all"}
                  className={gapScope === "all" ? "on" : ""}
                  onClick={() => setGapScope("all")}
                >
                  全部音轨
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={gapScope === "track"}
                  className={gapScope === "track" ? "on" : ""}
                  disabled={!p.doc.tracks.length}
                  onClick={() => setGapScope("track")}
                >
                  仅指定音轨
                </button>
              </div>
            </div>
            {gapScope === "track" && (
              <label>
                目标音轨
                <select
                  aria-label="插入空白目标音轨"
                  value={gapTargetTrack}
                  onChange={(e) => setGapTargetTrack(e.target.value)}
                >
                  {p.doc.tracks.map((t, i) => (
                    <option key={t.id} value={t.id}>
                      {String(i + 1).padStart(2, "0")} {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
                {gapTrackNotice && (
                  <p className="field-warn" role="status">
                    {gapTrackNotice}
                  </p>
                )}
                <p>
                  {gapScope === "all" ? (
                <>
                  从播放头 <strong>{clock(p.position)}</strong>{" "}
                  起，所有音轨同步后移，包括静音和独奏轨。跨过播放头的片段将在此处分割。
                </>
              ) : (
                <>
                  从播放头 <strong>{clock(p.position)}</strong> 起，仅「
                  <strong>
                    {p.doc.tracks.find((t) => t.id === gapTargetTrack)?.name ??
                      "当前音轨"}
                  </strong>
                  」轨后移，其余音轨保持原位。跨过播放头的本轨片段将在此处分割。
                </>
              )}
            </p>
            <label>
              空白时长（秒）
              <input
                name="seconds"
                type="number"
                min="0"
                step="any"
                defaultValue="2"
                required
                data-autofocus
                onFocus={(e) => e.target.select()}
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy && (
                <LoaderCircle size={14} className="spin" aria-hidden="true" />
              )}
              插入空白
            </button>
          </form>
        )}

        {p.type === "import" && (
          <>
            <details>
              <summary>登记素材作者与许可（可选）</summary>
              <div className="form-grid">
                {Object.entries({
                  creator: "作者",
                  license: "许可证",
                  source: "原始页面或来源",
                  licenseUrl: "许可证链接",
                }).map(([k, label]) => (
                  <label key={k}>
                    {label}
                    <input
                      autoComplete="off"
                      spellCheck={false}
                      value={credit[k as keyof typeof credit]}
                      onChange={(e) =>
                        Credit({ ...credit, [k]: e.target.value })
                      }
                    />
                  </label>
                ))}
              </div>
            </details>
            <label
              className="droparea"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void files(e.dataTransfer.files);
              }}
            >
              <FolderOpen aria-hidden="true" />
              <strong>选择或拖入音频素材</strong>
              <small>文件将复制到本地素材库；媒体容器仅读取音流</small>
              <input
                type="file"
                multiple
                accept="audio/*,video/*,.flac,.mkv,.aif"
                onChange={(e) => void files(e.target.files)}
              />
            </label>
            <h3>引用本地文件</h3>
            <p>长录音可直接引用原件。相对路径从下方目录解析。</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void wrap(async () => {
                  const a = await api<Asset>("/api/assets/path", {
                    path,
                    base: localBase,
                    attribution,
                  });
                  p.afterImport(a);
                  await p.refresh();
                  p.notify("已引用 " + a.name);
                  p.close();
                });
              }}
            >
              <label>
                素材路径
                <input
                  required
                  autoComplete="off"
                  spellCheck={false}
                  value={path}
                  onChange={(e) => Path(e.target.value)}
                  placeholder="录音.wav 或完整路径"
                />
              </label>
              <label>
                基准目录（可选）
                <input
                  autoComplete="off"
                  spellCheck={false}
                  value={localBase}
                  onChange={(e) => LB(e.target.value)}
                  placeholder="默认使用工作台源码目录"
                />
              </label>
              <button className="primary" disabled={busy}>
                {busy && (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                )}
                引用素材
              </button>
            </form>
          </>
        )}

        {p.type === "add" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const v = form(e);
              const startSamples = parseTimeToSamples(v.start);
              const inSamples = parseTimeToSamples(v.sourceIn);
              const outSamples = v.sourceOut.trim()
                ? parseTimeToSamples(v.sourceOut)
                : undefined;
              void wrap(async (rev) => {
                if (startSamples === null || inSamples === null)
                  throw Error("时间格式无效，请输入 MM:SS.mmm 或非负秒数");
                if (v.sourceOut.trim() && outSamples === null)
                  throw Error("素材出点格式无效，请输入 MM:SS.mmm 或非负秒数");
                const o: Op = {
                  type: "add",
                  asset: target,
                  track: selectedTrack,
                  start: startSamples,
                  sourceIn: inSamples,
                };
                if (outSamples !== undefined && outSamples !== null)
                  o.sourceOut = outSamples;
                await p.edit([o], rev, { silent: true });
                p.close();
              });
            }}
          >
            <label>
              素材
              <select
                value={target}
                required
                onChange={(e) => A(e.target.value)}
              >
                <option value="">选择素材</option>
                {library.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              目标轨道
              <select
                value={selectedTrack}
                onChange={(e) => T(e.target.value)}
              >
                {p.doc.tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            {timeField("start", "成片位置（秒）", formatTimecode(p.position))}
            <div className="form-grid">
              {timeField("sourceIn", "素材入点（秒）", "00:00.000")}
              {timeField(
                "sourceOut",
                "素材出点（秒）",
                "",
                false,
                "至素材末尾",
              )}
            </div>
            <small className="field-note">
              时间字段支持 MM:SS.mmm（如 06:15.500）或纯秒数（如 375.5）
            </small>
            <button disabled={busy || !target} className="primary">
              {busy && (
                <LoaderCircle size={14} className="spin" aria-hidden="true" />
              )}
              添加片段
            </button>
          </form>
        )}

        {p.type === "projects" && (
          <>
            <form
              className="inline"
              onSubmit={(e) => {
                e.preventDefault();
                void wrap(async () => {
                  p.open(
                    await api<Doc>("/api/projects", { name: projectName }),
                  );
                  p.close();
                });
              }}
            >
              <input
                aria-label="新工程名"
                placeholder="新工程名称"
                autoComplete="off"
                spellCheck={false}
                required
                value={projectName}
                onChange={(e) => PN(e.target.value)}
              />
              <button disabled={busy}>
                <Plus size={15} aria-hidden="true" />
                新建
              </button>
            </form>
            <form
              className="inline"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = renameDraft.trim();
                if (!trimmed || trimmed === p.doc.name) return;
                void wrap(async (rev) => {
                  await p.edit([{ type: "rename", name: trimmed }], rev, {
                    silent: true,
                  });
                  const updated = await api<Record<string, any>[]>(
                    "/api/projects",
                  );
                  L(updated);
                  p.notify("工程已重命名");
                }, p.doc.revision);
              }}
            >
              <input
                aria-label="重命名当前工程"
                placeholder="当前工程名称"
                autoComplete="off"
                spellCheck={false}
                maxLength={100}
                required
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
              />
              <button
                disabled={
                  busy || !renameDraft.trim() || renameDraft.trim() === p.doc.name
                }
              >
                <Pencil size={14} aria-hidden="true" />
                重命名
              </button>
            </form>
            <div className="project-list">
              <label>
                当前工程 ID
                <input
                  value={p.doc.id}
                  readOnly
                  autoComplete="off"
                  spellCheck={false}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              {rows.map((d) => {
                const isCurrent = d.id === p.doc.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    aria-current={isCurrent ? "true" : undefined}
                    className={isCurrent ? "current-project" : ""}
                    onClick={() =>
                      void wrap(async () => {
                        p.open(await api<Doc>("/api/projects/" + d.id));
                        p.close();
                      })
                    }
                  >
                    <FolderOpen size={15} aria-hidden="true" />
                    <span className="project-row-name">{d.name}</span>
                    {isCurrent && <em className="badge-current">当前</em>}
                    <small>r{d.revision}</small>
                  </button>
                );
              })}
            </div>
            <a
              className="btn"
              href={"/api/projects/" + p.doc.id + "/save"}
              download
            >
              <Download size={15} aria-hidden="true" />
              保存 timeline.json 副本
            </a>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void wrap(async () => {
                  p.open(await api<Doc>("/api/open", { path }));
                  p.close();
                });
              }}
            >
              <label>
                从文件恢复工程
                <input
                  required
                  autoComplete="off"
                  spellCheck={false}
                  value={path}
                  onChange={(e) => Path(e.target.value)}
                  placeholder="timeline.json 的完整路径"
                />
              </label>
              <button disabled={busy}>打开工程文件</button>
            </form>
          </>
        )}

        {p.type === "settings" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const v = form(e);
              Object.keys(v)
                .filter(
                  (k) =>
                    !v[k] && ["FREESOUND_TOKEN", "FREESOUND_OAUTH"].includes(k),
                )
                .forEach((k) => delete v[k]);
              void wrap(async () => {
                p.config(await api<Settings>("/api/settings", v));
                p.notify("设置已保存");
                p.close();
              });
            }}
          >
            <h3>
              人声识别 ·{" "}
              {p.settings.whisperReady ? "本地模型可用" : "需要模型目录"}
            </h3>
            <label>
              Whisper 模型目录
              <input
                name="STUDIO_WHISPER"
                autoComplete="off"
                spellCheck={false}
                defaultValue={p.settings.whisper}
              />
            </label>
            <h3>Freesound</h3>
            <div className="form-grid">
              <label>
                API Token
                <input
                  type="password"
                  autoComplete="new-password"
                  name="FREESOUND_TOKEN"
                  placeholder={
                    p.settings.freesound ? "已配置" : "搜索与 MP3 预览"
                  }
                />
              </label>
              <label>
                OAuth2 Bearer
                <input
                  type="password"
                  autoComplete="new-password"
                  name="FREESOUND_OAUTH"
                  placeholder={p.settings.oauth ? "已配置" : "原始文件下载"}
                />
              </label>
            </div>
            <small>本地数据目录　{p.settings.home}</small>
            <button disabled={busy} className="primary">
              {busy && (
                <LoaderCircle size={14} className="spin" aria-hidden="true" />
              )}
              保存设置
            </button>
          </form>
        )}

        {p.type === "inspect" && !c && (
          <div className="deleted-notice" role="status">
            <AlertTriangle size={18} aria-hidden="true" />
            <p>该片段已在最新工程版本中被删除。</p>
            <button type="button" className="primary" onClick={p.close}>
              关闭
            </button>
          </div>
        )}

        {p.type === "inspect" && c && initialClipTimes && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const v = form(e);
              const eff = effectiveClipFades(c);
              const changes: Record<string, unknown> = {
                name: v.name,
                track: selectedTrack,
                gain: +v.gain,
                pan: +v.pan,
              };
              const timeKeys = [
                "sourceIn",
                "sourceOut",
                "start",
                "fadeIn",
                "fadeOut",
              ] as const;
              for (const k of timeKeys) {
                const rawVal = (v[k] ?? "").trim();
                if (rawVal === initialClipTimes[k]) {
                  changes[k] =
                    k === "fadeIn"
                      ? eff.fadeIn
                      : k === "fadeOut"
                        ? eff.fadeOut
                        : c[k];
                } else {
                  const parsed = parseTimeToSamples(rawVal);
                  if (parsed === null) {
                    E("时间格式无效，请输入 MM:SS.mmm 或非负秒数");
                    return;
                  }
                  changes[k] = parsed;
                }
              }
              changes.denoise = v.denoise === "on";
              changes.normalize = v.normalize === "on";
              changes.duck = clipIsBgm ? clipDuck : false;

              const fadeOrTrimChanged =
                changes.sourceIn !== c.sourceIn ||
                changes.sourceOut !== c.sourceOut ||
                changes.fadeIn !== eff.fadeIn ||
                changes.fadeOut !== eff.fadeOut;

              for (const k of Object.keys(changes)) {
                if (k === "fadeIn" || k === "fadeOut") {
                  if (!fadeOrTrimChanged) delete changes[k];
                } else if (changes[k] === c[k as keyof Clip]) {
                  delete changes[k];
                }
              }
              void wrap(async (rev) => {
                if (Object.keys(changes).length)
                  await p.edit(
                    [{ type: "clip", id: c.id, set: changes }],
                    rev,
                    { silent: true },
                  );
                p.close();
              });
            }}
          >
            <label>
              片段名称
              <input
                name="name"
                autoComplete="off"
                spellCheck={false}
                defaultValue={c.name}
              />
            </label>
            <label>
              轨道
              <select
                name="track"
                value={selectedTrack}
                onChange={(e) => {
                  const nextId = e.target.value;
                  T(nextId);
                  const nextTrack = p.doc.tracks.find((t) => t.id === nextId);
                  if (nextTrack?.role !== "bgm") {
                    setClipDuck(false);
                  }
                }}
              >
                {p.doc.tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-grid">
              {timeField("start", "成片位置（秒）", initialClipTimes.start)}
              {numberField("gain", "片段增益（dB）", c.gain, ".1")}
              {timeField("sourceIn", "源入点（秒）", initialClipTimes.sourceIn)}
              {timeField(
                "sourceOut",
                "源出点（秒）",
                initialClipTimes.sourceOut,
              )}
              {timeField("fadeIn", "淡入（秒）", initialClipTimes.fadeIn)}
              {timeField("fadeOut", "淡出（秒）", initialClipTimes.fadeOut)}
              {numberField("pan", "声像（−1 左 / +1 右）", c.pan, ".01")}
            </div>
            <small className="field-note">
              时间字段支持 MM:SS.mmm（如 06:15.500）或纯秒数（如 375.5）
            </small>
            <div className="checks">
              <label>
                <input
                  type="checkbox"
                  name="denoise"
                  defaultChecked={c.denoise}
                />
                自动降噪
              </label>
              <label>
                <input
                  type="checkbox"
                  name="normalize"
                  defaultChecked={c.normalize}
                />
                响度标准化至 −16 LUFS
              </label>
              {clipIsBgm && (
                <label>
                  <input
                    type="checkbox"
                    name="duck"
                    checked={clipDuck}
                    onChange={(e) => setClipDuck(e.target.checked)}
                  />
                  对白触发 BGM 闪避
                </label>
              )}
            </div>
            <div className="row">
              <button className="primary" disabled={busy}>
                {busy && (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                )}
                应用修改
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void wrap(async (rev) => {
                    const r = await skill<{
                      language: string;
                      segments: { start: number; text: string }[];
                    }>(
                      "audio-editor",
                      {
                        action: "transcribe",
                        selected: c.id,
                      },
                      rev,
                    );
                    setTranscript(
                      r.segments
                        .map((s) => s.start.toFixed(2) + "s　" + s.text)
                        .join("\n") || "当前片段未识别到人声",
                    );
                  })
                }
              >
                识别人声
              </button>
              <button
                type="button"
                className="danger-btn"
                disabled={busy}
                onClick={() =>
                  void wrap(async (rev) => {
                    await p.edit([{ type: "delete", id: c.id }], rev, {
                      silent: true,
                    });
                    p.close();
                  })
                }
              >
                移除片段
              </button>
            </div>
            {transcript && (
              <label>
                识别结果
                <textarea
                  aria-label="识别结果"
                  readOnly
                  rows={4}
                  value={transcript}
                />
              </label>
            )}
          </form>
        )}

        {p.type === "search" && (
          <>
            <form
              className="inline"
              onSubmit={(e) => {
                e.preventDefault();
                void wrap(async (rev) => {
                  L([]);
                  QR(false);
                  L(
                    await skill(
                      "sound-search",
                      {
                        action: "search",
                        provider,
                        query: term,
                      },
                      rev,
                    ),
                  );
                  QR(true);
                }, p.doc.revision);
              }}
            >
              <select
                aria-label="音效来源"
                value={provider}
                onChange={(e) => P(e.target.value)}
              >
                {["本地", "Openverse", "Freesound"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <input
                aria-label="搜索音效关键词"
                autoComplete="off"
                spellCheck={false}
                value={term}
                required
                onChange={(e) => Q(e.target.value)}
                placeholder="雨声、玻璃、rain…"
              />
              <button disabled={busy}>
                <Search size={15} aria-hidden="true" />
                搜索
              </button>
            </form>
            <div className="results">
              {queryResult && !rows.length && (
                <p>没有匹配音效，试试其他关键词或来源。</p>
              )}
              {rows.map((r) => (
                <article key={r.key}>
                  <strong>{r.name}</strong>
                  <small>
                    {r.creator}　{r.license}　{r.variant}
                  </small>
                  {r.source?.startsWith("http") && (
                    <a href={r.source} target="_blank" rel="noreferrer">
                      来源页 <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                  {r.preview && (
                    <audio controls preload="none" src={r.preview} />
                  )}
                  <div className="row">
                    {r.asset ? (
                      <button
                        type="button"
                        onClick={() => {
                          p.afterImport(
                            library.find((a) => a.id === r.asset) ??
                              ({ id: r.asset } as Asset),
                          );
                          p.notify("已在素材库选中");
                          p.close();
                        }}
                      >
                        选用素材
                      </button>
                    ) : (
                      [
                        false,
                        ...(r.provider === "Freesound" ? [true] : []),
                      ].map((original) => (
                        <button
                          key={String(original)}
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void wrap(async (rev) => {
                              p.afterImport(
                                await skill(
                                  "sound-search",
                                  {
                                    action: "download",
                                    key: r.key,
                                    original,
                                  },
                                  rev,
                                ),
                              );
                              await p.refresh();
                              p.notify("素材已入库");
                              p.close();
                            }, p.doc.revision)
                          }
                        >
                          {original
                            ? "下载原件"
                            : "导入" +
                              (r.variant?.includes("预览")
                                ? "预览"
                                : "源站音频")}
                        </button>
                      ))
                    )}
                  </div>
                </article>
              ))}
            </div>
          </>
        )}

        {p.type === "asset" && p.asset && (
          <>
            <h3>{p.asset.name}</h3>
            <audio
              controls
              preload="metadata"
              src={"/api/assets/" + p.asset.id + "/media"}
            />
            <dl>
              {Object.entries({
                时长:
                  formatTimecode(p.asset.samples) +
                  "（" +
                  sec(p.asset.samples) +
                  " 秒）",
                格式: p.asset.format,
                引用路径: p.asset.path,
                来源: p.asset.attribution.provider,
                作者: p.asset.attribution.creator || "未登记",
                许可: p.asset.attribution.license,
                来源页: p.asset.attribution.source,
                许可链接: p.asset.attribution.licenseUrl,
                采用版本: p.asset.attribution.variant,
              }).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>
                    {v.startsWith("http") ? (
                      <a href={v} target="_blank" rel="noreferrer">
                        {v}
                      </a>
                    ) : (
                      v || "—"
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}

        {p.type === "export" && (
          <>
            <div className="export-summary">
              <span>
                工程 <strong>r{p.doc.revision}</strong>
              </span>
              <i>·</i>
              <span>
                总时长 <strong className="mono">{clock(totalSamples)}</strong>
              </span>
              <i>·</i>
              <span>
                可听轨{" "}
                <strong className="mono">
                  {audibleTracks.length}/{p.doc.tracks.length}
                </strong>
              </span>
            </div>
            {hasMixGuardWarning && (
              <div className="export-warning" role="status">
                <div className="export-warning-head">
                  <AlertTriangle size={15} aria-hidden="true" />
                  <strong>
                    当前存在
                    {soloTracks.length > 0
                      ? ` ${soloTracks.length} 条独奏轨`
                      : ""}
                    {soloTracks.length > 0 && mutedTracks.length > 0 ? "、" : ""}
                    {mutedTracks.length > 0
                      ? ` ${mutedTracks.length} 条静音轨`
                      : ""}
                  </strong>
                </div>
                <p>
                  {soloTracks.length > 0 && (
                    <>仅独奏：{soloTracks.map((t) => t.name).join("、")}。 </>
                  )}
                  {mutedTracks.length > 0 && (
                    <>已静音：{mutedTracks.map((t) => t.name).join("、")}。 </>
                  )}
                  {silentTracks.length > 0 && (
                    <>
                      静音或非独奏轨（{silentTracks.map((t) => t.name).join("、")}
                      ）在混音与独立音轨中将输出静音。
                    </>
                  )}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void wrap(async (rev) => {
                      const ops: Op[] = p.doc.tracks
                        .filter((t) => t.muted || t.solo)
                        .map((t) => ({
                          type: "track",
                          id: t.id,
                          set: { muted: false, solo: false },
                        }));
                      if (ops.length) {
                        await p.edit(ops, rev, { silent: true });
                        p.notify("已取消所有静音与独奏");
                      }
                    }, p.doc.revision)
                  }
                >
                  先取消所有静音/独奏
                </button>
              </div>
            )}
            <p>沿用时间轴的增益、声像、效果及当前混音状态输出成品。</p>
            <div className="formats">
              {[
                ["wav", "WAV", "48 kHz · 24 bit"],
                ["mp3", "MP3", "256 kb/s"],
                ["stems", "独立音轨", "24 bit WAV · ZIP"],
                ["otio", "OTIO", "可交换剪辑工程"],
                ["licenses", "版权清单", "来源与许可 · CSV"],
              ].map(([k, n, info]) => (
                <button
                  key={k}
                  type="button"
                  disabled={busy}
                  className={k === format ? "current" : ""}
                  onClick={() => {
                    F(k);
                    J(null);
                  }}
                >
                  <strong>{n}</strong>
                  <small>{info}</small>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() =>
                void wrap(async (rev) => {
                  J(null);
                  const { job } = await skill<{ job: string }>(
                    "audio-render",
                    { action: "export", format },
                    rev,
                  );
                  for (;;) {
                    const r = await api<Record<string, string>>(
                      "/api/jobs/" + job,
                    );
                    if (r.state === "failed") throw Error(r.error);
                    if (r.state === "done") {
                      J({ ...r, id: job });
                      break;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 500));
                  }
                }, p.doc.revision)
              }
            >
              {busy ? (
                <LoaderCircle size={15} className="spin" aria-hidden="true" />
              ) : (
                <Download size={15} aria-hidden="true" />
              )}
              {busy ? "正在导出…" : "开始导出"}
            </button>
            {job && (
              <div className="render-result">
                <Check size={16} aria-hidden="true" />
                文件已生成{" "}
                <a href={"/api/jobs/" + job.id + "/file"} download>
                  {job.name}
                </a>
                <small>{job.file}</small>
              </div>
            )}
          </>
        )}

        {busy && p.type !== "export" && (
          <p className="busy">
            <LoaderCircle size={16} aria-hidden="true" />
            处理中…
          </p>
        )}
        {error && (
          <div className="error-box">
            <p role="alert" className="error">
              {error}
            </p>
            {retryFn && (
              <button
                type="button"
                className="retry-btn"
                disabled={busy}
                onClick={() => {
                  const latest = p.doc.revision;
                  setBaseRev(latest);
                  void wrap(retryFn, latest);
                }}
              >
                <RefreshCw size={13} aria-hidden="true" />
                按最新 r{liveRev} 重试
              </button>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
