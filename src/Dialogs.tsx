import { useEffect, useState, FormEvent } from "react";
import {
  X,
  Download,
  LoaderCircle,
  FolderOpen,
  Search,
  Plus,
  ExternalLink,
  Check,
} from "lucide-react";
import { api, Asset, Clip, Doc, Op, RATE, Settings, clock, sec } from "./types";
type Props = {
  position: number;
  type: string;
  doc: Doc;
  clip?: Clip;
  settings: Settings;
  close: () => void;
  edit: (ops: Op[], revision?: number) => Promise<void>;
  refresh: () => Promise<void>;
  open: (d: Doc) => void;
  notify: (s: string) => void;
  config: (s: Settings) => void;
  asset?: Asset;
  afterImport: (a: Asset) => void;
};
export function Dialogs(p: Props) {
  const [transcript, setTranscript] = useState("");
  const [busy, B] = useState(false),
    [error, E] = useState(""),
    [rows, L] = useState<Record<string, any>[]>([]),
    [rev] = useState(p.doc.revision),
    [format, F] = useState("wav"),
    [job, J] = useState<Record<string, string> | null>(null),
    [provider, P] = useState("本地"),
    [term, Q] = useState(""),
    [queryResult, QR] = useState(false);
  const [projectName, PN] = useState(""),
    [path, Path] = useState("");
  const [selectedTrack, T] = useState(
    p.clip?.track ?? p.doc.tracks[0]?.id ?? "",
  );
  const [target, A] = useState(p.asset?.id ?? "");
  const [library, Lib] = useState<Asset[]>([]);
  const [localBase, LB] = useState(""),
    [credit, Credit] = useState({
      creator: "",
      license: "",
      source: "",
      licenseUrl: "",
    });
  const attribution = Object.fromEntries(
    Object.entries(credit).filter(([, v]) => v.trim()),
  );
  const wrap = async (fn: () => Promise<void>) => {
    E("");
    B(true);
    try {
      await fn();
    } catch (e) {
      E(e instanceof Error ? e.message : String(e));
    } finally {
      B(false);
    }
  };
  useEffect(() => {
    if (p.type === "projects")
      api<Record<string, any>[]>("/api/projects")
        .then(L)
        .catch((e) => E(e.message));
    if (p.type === "add")
      api<Asset[]>("/api/assets")
        .then(Lib)
        .catch((e) => E(e.message));
  }, [p.type]);
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (e.key === "Escape") p.close();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  const skill = <T,>(name: string, payload: object) =>
    api<T>("/api/projects/" + p.doc.id + "/skills/" + name, {
      revision: rev,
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
  const number = (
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
  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) p.close();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={titles[p.type]}
        className={p.type === "gap" ? "dialog short" : "dialog"}
      >
        <header>
          <h2>{titles[p.type]}</h2>
          <button aria-label="关闭" onClick={p.close}>
            <X size={18} />
          </button>
        </header>
        <div className="dialog-body">
          {p.type === "gap" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const duration = Math.round(Number(form(e).seconds) * RATE);
                void wrap(async () => {
                  if (!Number.isSafeInteger(duration) || duration < 1)
                    throw Error("请输入正秒数，取整后须至少为一个采样");
                  await p.edit(
                    [{ type: "insert-gap", at: p.position, duration }],
                    rev,
                  );
                  p.close();
                });
              }}
            >
              <p>
                从播放头 <strong>{clock(p.position)}</strong> 起，所有音轨同步后移，包括静音和独奏轨。
                跨过播放头的片段将在此处分割。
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
                  autoFocus
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button className="primary" disabled={busy}>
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
                <FolderOpen />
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
                    value={path}
                    onChange={(e) => Path(e.target.value)}
                    placeholder="录音.wav 或完整路径"
                  />
                </label>
                <label>
                  基准目录（可选）
                  <input
                    value={localBase}
                    onChange={(e) => LB(e.target.value)}
                    placeholder="默认使用工作台源码目录"
                  />
                </label>
                <button className="primary" disabled={busy}>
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
                void wrap(async () => {
                  const o: Op = {
                    type: "add",
                    asset: target,
                    track: selectedTrack,
                    start: Math.round(+v.start * RATE),
                    sourceIn: Math.round(+v.sourceIn * RATE),
                  };
                  if (v.sourceOut)
                    o.sourceOut = Math.round(+v.sourceOut * RATE);
                  await p.edit([o], rev);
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
              {number("start", "成片位置（秒）", p.position / RATE)}
              <div className="form-grid">
                {number("sourceIn", "素材入点（秒）", 0)}
                <label>
                  素材出点（秒）
                  <input
                    name="sourceOut"
                    type="number"
                    step=".001"
                    placeholder="至素材末尾"
                  />
                </label>
              </div>
              <button disabled={busy || !target} className="primary">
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
                  required
                  value={projectName}
                  onChange={(e) => PN(e.target.value)}
                />
                <button disabled={busy}>
                  <Plus size={15} />
                  新建
                </button>
              </form>
              <div className="project-list">
                <label>
                  当前工程 ID
                  <input
                    value={p.doc.id}
                    readOnly
                    onFocus={(e) => e.target.select()}
                  />
                </label>
                {rows.map((d) => (
                  <button
                    key={d.id}
                    onClick={() =>
                      void wrap(async () => {
                        p.open(await api<Doc>("/api/projects/" + d.id));
                        p.close();
                      })
                    }
                  >
                    <FolderOpen size={15} />
                    {d.name}
                    <small>r{d.revision}</small>
                  </button>
                ))}
              </div>
              <a
                className="btn"
                href={"/api/projects/" + p.doc.id + "/save"}
                download
              >
                <Download size={15} />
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
                      !v[k] &&
                      ["FREESOUND_TOKEN", "FREESOUND_OAUTH"].includes(k),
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
                保存设置
              </button>
            </form>
          )}
          {p.type === "inspect" && c && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const v = form(e);
                const changes: Record<string, unknown> = {
                  name: v.name,
                  track: v.track,
                  gain: +v.gain,
                  pan: +v.pan,
                };
                for (const k of [
                  "sourceIn",
                  "sourceOut",
                  "start",
                  "fadeIn",
                  "fadeOut",
                ])
                  changes[k] = Math.round(+v[k] * RATE);
                for (const k of ["denoise", "normalize", "duck"])
                  changes[k] = v[k] === "on";
                for (const k of Object.keys(changes)) {
                  if (changes[k] === c[k as keyof Clip]) delete changes[k];
                }
                void wrap(async () => {
                  if (Object.keys(changes).length)
                    await p.edit(
                      [{ type: "clip", id: c.id, set: changes }],
                      rev,
                    );
                  p.close();
                });
              }}
            >
              <label>
                片段名称
                <input name="name" defaultValue={c.name} />
              </label>
              <label>
                轨道
                <select name="track" defaultValue={c.track}>
                  {p.doc.tracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="form-grid">
                {number("start", "成片位置（秒）", sec(c.start), "any")}
                {number("gain", "片段增益（dB）", c.gain, ".1")}
                {number("sourceIn", "源入点（秒）", sec(c.sourceIn), "any")}
                {number("sourceOut", "源出点（秒）", sec(c.sourceOut), "any")}
                {number("fadeIn", "淡入（秒）", sec(c.fadeIn), "any")}
                {number("fadeOut", "淡出（秒）", sec(c.fadeOut), "any")}
                {number("pan", "声像（−1 左 / +1 右）", c.pan, ".01")}
              </div>
              <div className="checks">
                {[
                  ["denoise", "自动降噪"],
                  ["normalize", "响度标准化至 −16 LUFS"],
                  ...(p.doc.tracks.find((t) => t.id === c.track)?.role === "bgm"
                    ? [["duck", "对白触发 BGM 闪避"]]
                    : []),
                ].map(([k, label]) => (
                  <label key={k}>
                    <input
                      type="checkbox"
                      name={k}
                      defaultChecked={!!c[k as keyof Clip]}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <div className="row">
                <button className="primary" disabled={busy}>
                  应用修改
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void wrap(async () => {
                      const r = await skill<{
                        language: string;
                        segments: { start: number; text: string }[];
                      }>("audio-editor", {
                        action: "transcribe",
                        selected: c.id,
                      });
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
                  disabled={busy}
                  onClick={() =>
                    void wrap(async () => {
                      await p.edit([{ type: "delete", id: c.id }], rev);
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
                  void wrap(async () => {
                    L([]);
                    QR(false);
                    L(
                      await skill("sound-search", {
                        action: "search",
                        provider,
                        query: term,
                      }),
                    );
                    QR(true);
                  });
                }}
              >
                <select value={provider} onChange={(e) => P(e.target.value)}>
                  {["本地", "Openverse", "Freesound"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
                <input
                  value={term}
                  required
                  onChange={(e) => Q(e.target.value)}
                  placeholder="雨声、玻璃、rain…"
                />
                <button disabled={busy}>
                  <Search size={15} />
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
                        来源页 <ExternalLink size={12} />
                      </a>
                    )}
                    {r.preview && (
                      <audio controls preload="none" src={r.preview} />
                    )}
                    <div className="row">
                      {r.asset ? (
                        <button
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
                            disabled={busy}
                            onClick={() =>
                              void wrap(async () => {
                                p.afterImport(
                                  await skill("sound-search", {
                                    action: "download",
                                    key: r.key,
                                    original,
                                  }),
                                );
                                await p.refresh();
                                p.notify("素材已入库");
                                p.close();
                              })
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
                  时长: sec(p.asset.samples) + " 秒",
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
              <p>渲染工程 r{rev}，沿用时间轴的增益、声像、效果及混音状态。</p>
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
                className="primary"
                disabled={busy}
                onClick={() =>
                  void wrap(async () => {
                    J(null);
                    const { job } = await skill<{ job: string }>(
                      "audio-render",
                      { action: "export", format },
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
                  })
                }
              >
                <Download size={15} />
                开始导出
              </button>
              {job && (
                <div className="render-result">
                  <Check size={16} />
                  文件已生成{" "}
                  <a href={"/api/jobs/" + job.id + "/file"} download>
                    {job.name}
                  </a>
                  <small>{job.file}</small>
                </div>
              )}
            </>
          )}
          {busy && (
            <p className="busy">
              <LoaderCircle size={16} />
              处理中…
            </p>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
