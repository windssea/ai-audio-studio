import { useEffect, useMemo, useState } from "react";
import {
  Sparkles,
  Activity,
  Check,
  AlertTriangle,
  XCircle,
  Copy,
  LoaderCircle,
  Play,
  Repeat2,
  RefreshCw,
  Tag,
  Trash2,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import {
  ApiError,
  AsmrAnalysis,
  AsmrConfig,
  AsmrLoopResult,
  AsmrPreset,
  AsmrPresetId,
  AsmrTag,
  AsmrTagCategory,
  Clip,
  Doc,
  Op,
  RATE,
  api,
  clock,
} from "./types";
import { ModalShell } from "./ModalShell";

const FALLBACK_PRESETS: AsmrPreset[] = [
  {
    id: "whisper",
    name: "耳语型（Whisper ASMR）",
    shortName: "耳语型",
    tag: "人声近场",
    summary: "保留耳语柔和质感与自然呼吸，轻度压制底噪并动态柔化高频齿音",
    highlights: [
      "轻度降噪 3 dB，保留自然呼吸与口腔微细节",
      "高通 45 Hz 过滤低频喷麦，动态柔化齿音",
      "温和压缩 1.3:1 · 真峰值 -3 dBTP · 目标 -23 LUFS",
    ],
    config: {
      enabled: true,
      preset: "whisper",
      denoiseDb: 3,
      highpassHz: 45,
      compressionRatio: 1.3,
      truePeakDb: -3,
      targetLufs: -23,
      crossfadeMs: 120,
      protectBinaural: true,
      preserveSilence: true,
      preserveTransients: true,
      spatial: { enabled: false, azimuth: 0, distance: 1.0 },
    },
  },
  {
    id: "tapping",
    name: "敲击型（Tapping ASMR）",
    shortName: "敲击型",
    tag: "清脆瞬态",
    summary: "保留清脆敲击瞬态起音与木质/玻璃质感，温和限制异常尖峰",
    highlights: [
      "轻度降噪 2 dB + 高通 40 Hz，底噪洁净不损余韵",
      "慢启动温和压缩 1.2:1，完整保留敲击瞬态冲击",
      "真峰值 -3 dBTP 限制异常爆音 · 交叉淡化 40 ms",
    ],
    config: {
      enabled: true,
      preset: "tapping",
      denoiseDb: 2,
      highpassHz: 40,
      compressionRatio: 1.2,
      truePeakDb: -3,
      targetLufs: -22,
      crossfadeMs: 40,
      protectBinaural: true,
      preserveSilence: true,
      preserveTransients: true,
      spatial: { enabled: false, azimuth: 0, distance: 1.0 },
    },
  },
  {
    id: "satisfying",
    name: "解压型（Satisfying ASMR）",
    shortName: "解压型",
    tag: "质感纹理",
    summary: "适合切割、史莱姆、酥脆揉捏等解压素材，温和凸显高频纹理微细节",
    highlights: [
      "降噪 2 dB + 高通 35 Hz，保留低频厚重质感",
      "温和微细节增强，纹理清晰不刺耳",
      "压缩 1.4:1 · 真峰值 -2 dBTP · 目标 -21 LUFS",
    ],
    config: {
      enabled: true,
      preset: "satisfying",
      denoiseDb: 2,
      highpassHz: 35,
      compressionRatio: 1.4,
      truePeakDb: -2,
      targetLufs: -21,
      crossfadeMs: 60,
      protectBinaural: true,
      preserveSilence: true,
      preserveTransients: true,
      spatial: { enabled: false, azimuth: 0, distance: 1.0 },
    },
  },
  {
    id: "brushing",
    name: "摩擦型（Brushing ASMR）",
    shortName: "摩擦型",
    tag: "连续细噪",
    summary: "严格禁用强噪声门以保护细腻刷擦声，高通 55 Hz 减少手持低频震动",
    highlights: [
      "极轻降噪 1 dB，绝不使用强门限吞噬刷擦细节",
      "高通 55 Hz 滤除麦架震动与手持低频隆隆声",
      "极轻压缩 1.1:1 · 200 ms 长交叉淡化",
    ],
    config: {
      enabled: true,
      preset: "brushing",
      denoiseDb: 1,
      highpassHz: 55,
      compressionRatio: 1.1,
      truePeakDb: -3,
      targetLufs: -24,
      crossfadeMs: 200,
      protectBinaural: true,
      preserveSilence: true,
      preserveTransients: true,
      spatial: { enabled: false, azimuth: 0, distance: 1.0 },
    },
  },
  {
    id: "sleep",
    name: "助眠型（Sleep ASMR）",
    shortName: "助眠型",
    tag: "舒缓低响度",
    summary: "低响度舒缓平稳，强真峰值护栏防突发高音量惊醒，400 ms 平滑过渡",
    highlights: [
      "降噪 4 dB + 高通 40 Hz，背景宁静放松",
      "严格真峰值 -4 dBTP + -26 LUFS 低响度防惊醒",
      "压缩 1.5:1 平滑突刺 · 400 ms 长交叉淡化",
    ],
    config: {
      enabled: true,
      preset: "sleep",
      denoiseDb: 4,
      highpassHz: 40,
      compressionRatio: 1.5,
      truePeakDb: -4,
      targetLufs: -26,
      crossfadeMs: 400,
      protectBinaural: true,
      preserveSilence: true,
      preserveTransients: true,
      spatial: { enabled: false, azimuth: 0, distance: 1.0 },
    },
  },
  {
    id: "binaural",
    name: "双耳型（3D Binaural ASMR）",
    shortName: "双耳 3D",
    tag: "空间相位保护",
    summary:
      "严格立体声联动保护原始双耳相位，支持单声源按需空间定位（真实双耳录音默认关闭重复空间化）",
    highlights: [
      "立体声严格联动降噪与动态，零双耳相位漂移",
      "降噪 2 dB + 高通 35 Hz + 1.1:1 极轻压缩",
      "可选方位角/距离空间定位（已有双耳录音默认关闭重复空间化）",
    ],
    config: {
      enabled: true,
      preset: "binaural",
      denoiseDb: 2,
      highpassHz: 35,
      compressionRatio: 1.1,
      truePeakDb: -3,
      targetLufs: -23,
      crossfadeMs: 150,
      protectBinaural: true,
      preserveSilence: true,
      preserveTransients: true,
      spatial: { enabled: false, azimuth: 0, distance: 1.0 },
    },
  },
];

export const PRESET_LABELS: Record<string, string> = {
  whisper: "耳语型",
  tapping: "敲击型",
  satisfying: "解压型",
  brushing: "摩擦型",
  sleep: "助眠型",
  binaural: "双耳 3D",
  custom: "自定义",
};

const CATEGORY_META: Record<
  AsmrTagCategory,
  { label: string; color: string }
> = {
  whisper: { label: "耳语", color: "#38bdf8" },
  tapping: { label: "敲击", color: "#f59e0b" },
  brushing: { label: "摩擦", color: "#34d399" },
  anomaly: { label: "异常", color: "#f43f5e" },
  loopable: { label: "可循环", color: "#a78bfa" },
  silence: { label: "留白", color: "#94a3b8" },
};

type Props = {
  doc: Doc;
  clip?: Clip;
  close: () => void;
  edit: (
    ops: Op[],
    revision?: number,
    opts?: { silent?: boolean },
  ) => Promise<void>;
  refresh: () => Promise<void>;
  applyDoc: (d: Doc) => void;
  selectClip: (id: string) => void;
  seek: (sample: number) => void;
  notify: (msg: string) => void;
};

function cloneConfig(cfg: AsmrConfig): AsmrConfig {
  return {
    ...cfg,
    spatial: {
      enabled: cfg.spatial?.enabled ?? false,
      azimuth: cfg.spatial?.azimuth ?? 0,
      distance: cfg.spatial?.distance ?? 1.0,
    },
  };
}

export function AsmrDialog({
  doc,
  clip,
  close,
  edit,
  refresh,
  applyDoc,
  selectClip,
  seek,
  notify,
}: Props) {
  const audioClips = useMemo(
    () => doc.clips.filter((c) => doc.assets[c.asset]?.audio),
    [doc.clips, doc.assets],
  );
  const [presets, setPresets] = useState<AsmrPreset[]>(FALLBACK_PRESETS);
  const [targetId, setTargetId] = useState<string>(
    () => clip?.id ?? audioClips[0]?.id ?? "",
  );
  const targetClip =
    doc.clips.find((c) => c.id === targetId) ?? audioClips[0] ?? undefined;

  const [tab, setTab] = useState<"config" | "analyze">("config");
  const [cfg, setCfg] = useState<AsmrConfig>(() =>
    cloneConfig(targetClip?.asmr ?? FALLBACK_PRESETS[0].config),
  );
  const [baseRev, setBaseRev] = useState(doc.revision);
  const [retryFn, setRetryFn] = useState<
    ((rev: number) => Promise<void>) | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const [analysis, setAnalysis] = useState<AsmrAnalysis | null>(null);
  const [markerFilter, setMarkerFilter] = useState<"all" | AsmrTagCategory>(
    "all",
  );
  const [loopRepeats, setLoopRepeats] = useState(3);
  const [loopCrossfadeMs, setLoopCrossfadeMs] = useState(
    () => targetClip?.asmr?.crossfadeMs ?? 150,
  );
  const [loopAddTimeline, setLoopAddTimeline] = useState(true);
  const [loopResult, setLoopResult] = useState<AsmrLoopResult | null>(null);

  useEffect(() => {
    api<{ presets: AsmrPreset[] }>("/api/asmr/presets")
      .then((res) => {
        if (res.presets?.length) setPresets(res.presets);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (targetClip) {
      setCfg(cloneConfig(targetClip.asmr ?? presets[0].config));
      setLoopCrossfadeMs(targetClip.asmr?.crossfadeMs ?? 150);
      setAnalysis(null);
      setLoopResult(null);
    }
  }, [targetClip?.id]);

  const liveRev = doc.revision;

  const wrap = async (
    label: string,
    fn: (rev: number) => Promise<void>,
    revOverride?: number,
  ) => {
    const revToUse = revOverride ?? baseRev;
    setError("");
    setRetryFn(null);
    setBusy(true);
    setBusyLabel(label);
    try {
      await fn(revToUse);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setRetryFn(() => fn);
      }
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setBusyLabel("");
    }
  };

  const activePresetObj = presets.find((p) => p.id === cfg.preset);

  const selectPreset = (preset: AsmrPreset) => {
    setCfg(cloneConfig(preset.config));
    setLoopCrossfadeMs(preset.config.crossfadeMs);
  };

  const patchCfg = (patch: Partial<AsmrConfig>) => {
    setCfg((prev) => ({
      ...prev,
      ...patch,
      enabled: true,
    }));
  };

  const patchSpatial = (patch: Partial<NonNullable<AsmrConfig["spatial"]>>) => {
    setCfg((prev) => ({
      ...prev,
      enabled: true,
      spatial: {
        enabled: prev.spatial?.enabled ?? false,
        azimuth: prev.spatial?.azimuth ?? 0,
        distance: prev.spatial?.distance ?? 1.0,
        ...patch,
      },
    }));
  };

  const exportJson = useMemo(() => {
    const clean: Record<string, unknown> = {
      preset: cfg.preset,
      denoiseDb: cfg.denoiseDb,
      highpassHz: cfg.highpassHz,
      compressionRatio: cfg.compressionRatio,
      truePeakDb: cfg.truePeakDb,
      targetLufs: cfg.targetLufs,
      crossfadeMs: cfg.crossfadeMs,
      protectBinaural: cfg.protectBinaural,
      preserveSilence: cfg.preserveSilence,
      preserveTransients: cfg.preserveTransients,
    };
    if (cfg.spatial?.enabled || cfg.preset === "binaural") {
      clean.spatial = cfg.spatial;
    }
    return JSON.stringify(clean, null, 2);
  }, [cfg]);

  const copyConfigJson = async () => {
    try {
      await navigator.clipboard.writeText(exportJson);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = exportJson;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    notify("已复制 ASMR 优化配置 JSON");
    setTimeout(() => setCopied(false), 1800);
  };

  const applyToClip = () => {
    if (!targetClip) return;
    const payload: AsmrConfig = { ...cloneConfig(cfg), enabled: true };
    void wrap("正在应用 ASMR 优化…", async (rev) => {
      await edit(
        [{ type: "clip", id: targetClip.id, set: { asmr: payload } }],
        rev,
        { silent: true },
      );
      setBaseRev(rev + 1);
      notify(
        `已应用 ASMR 优化（${PRESET_LABELS[payload.preset] ?? payload.preset}），按 Ctrl+Z 可撤销`,
      );
    });
  };

  const clearOptimization = () => {
    if (!targetClip) return;
    void wrap("正在清除 ASMR 优化…", async (rev) => {
      await edit(
        [{ type: "clip", id: targetClip.id, set: { asmr: null } }],
        rev,
        { silent: true },
      );
      setBaseRev(rev + 1);
      notify("已禁用并恢复片段原始音频，按 Ctrl+Z 可撤销");
    });
  };

  const runAnalysis = (mode: "raw" | "auto") => {
    if (!targetClip) return;
    const endpoint =
      mode === "raw"
        ? `/api/projects/${doc.id}/asmr/analyze`
        : `/api/projects/${doc.id}/asmr/quality`;
    void wrap(
      mode === "raw" ? "正在分析触发音与声学指标…" : "正在质检当前优化效果…",
      async () => {
        const res = await api<AsmrAnalysis>(endpoint, {
          clipId: targetClip.id,
          mode,
        });
        setAnalysis(res);
        setMarkerFilter("all");
      },
    );
  };

  const commitTagsToTimeline = (tags: AsmrTag[] | null) => {
    if (!targetClip) return;
    void wrap(
      tags ? "正在写入时间轴触发音标记…" : "正在清除时间轴标记…",
      async (rev) => {
        await edit(
          [{ type: "clip", id: targetClip.id, set: { asmrTags: tags } }],
          rev,
          { silent: true },
        );
        setBaseRev(rev + 1);
        notify(
          tags
            ? `已将 ${tags.length} 条 ASMR 触发音/异常标记显示到时间轴`
            : "已清除时间轴上的 ASMR 标记",
        );
      },
    );
  };

  const generateSeamlessLoop = () => {
    if (!targetClip) return;
    void wrap("正在生成等功率无缝循环 WAV…", async (rev) => {
      const res = await api<AsmrLoopResult>(
        `/api/projects/${doc.id}/asmr/loop`,
        {
          clipId: targetClip.id,
          repeats: loopRepeats,
          crossfadeMs: loopCrossfadeMs,
          applyAsmr: true,
          addToTimeline: loopAddTimeline,
          ...(loopAddTimeline ? { revision: rev } : {}),
        },
      );
      setLoopResult(res);
      await refresh();
      if (res.document) {
        applyDoc(res.document);
        setBaseRev(res.document.revision);
      }
      notify(
        loopAddTimeline
          ? `已生成并入轨无缝循环素材（${res.durationSec}s，交叉淡化 ${res.crossfadeMs}ms）`
          : `已生成无缝循环素材「${res.asset.name}」并登记到素材库`,
      );
    });
  };

  const jumpToMarker = (m: AsmrTag) => {
    if (!targetClip) return;
    const timelineSec =
      m.timelineStart ??
      (targetClip.start +
        Math.round(m.start * RATE) -
        targetClip.sourceIn) /
        RATE;
    const targetSample = Math.max(0, Math.round(timelineSec * RATE));
    selectClip(targetClip.id);
    seek(targetSample);
    notify(`已定位播放头至 ${clock(targetSample)}（${m.label}）`);
  };

  const filteredMarkers = useMemo(() => {
    if (!analysis) return [];
    if (markerFilter === "all") return analysis.markers;
    return analysis.markers.filter((m) => m.category === markerFilter);
  }, [analysis, markerFilter]);

  return (
    <ModalShell title="ASMR 专属音频优化与触发音分析" close={close} wide>
      <div className="dialog-body asmr-dialog">
        {liveRev > baseRev && !retryFn && (
          <div className="rev-banner">
            <span>外部已同步至最新版本 r{liveRev}</span>
            <button type="button" onClick={() => setBaseRev(liveRev)}>
              采用最新 r{liveRev}
            </button>
          </div>
        )}

        <div className="asmr-top-strip">
          <label className="asmr-clip-picker">
            <span>目标片段</span>
            <select
              aria-label="ASMR 目标片段"
              value={targetClip?.id ?? ""}
              onChange={(e) => {
                setTargetId(e.target.value);
                selectClip(e.target.value);
              }}
              disabled={!audioClips.length}
            >
              {audioClips.length === 0 && (
                <option value="">工程暂无音频片段</option>
              )}
              {audioClips.map((c) => {
                const tr = doc.tracks.find((t) => t.id === c.track);
                return (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {tr ? `（${tr.name}）` : ""}
                    {c.asmr?.enabled
                      ? ` · ASMR ${PRESET_LABELS[c.asmr.preset] ?? ""}`
                      : ""}
                  </option>
                );
              })}
            </select>
          </label>
          <div className="asmr-tabs" role="tablist" aria-label="ASMR 功能切换">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "config"}
              className={tab === "config" ? "on" : ""}
              onClick={() => setTab("config")}
            >
              <Sliders size={14} aria-hidden="true" />
              预设与参数优化
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "analyze"}
              className={tab === "analyze" ? "on" : ""}
              onClick={() => setTab("analyze")}
            >
              <Activity size={14} aria-hidden="true" />
              触发音分析与无缝循环
            </button>
          </div>
        </div>

        {!targetClip ? (
          <p className="hint">
            请先在时间轴放入至少一个音频片段，再打开 ASMR 优化面板。
          </p>
        ) : tab === "config" ? (
          <div className="asmr-section">
            <div className="asmr-status-row">
              <span
                className={
                  "asmr-pill " + (targetClip.asmr?.enabled ? "active" : "")
                }
              >
                <Sparkles size={12} aria-hidden="true" />
                {targetClip.asmr?.enabled
                  ? `当前已启用：${PRESET_LABELS[targetClip.asmr.preset] ?? targetClip.asmr.preset}`
                  : "当前片段未启用 ASMR 优化（原声直通）"}
              </span>
              <small>
                非破坏性写入时间轴 · 支持 Ctrl+Z 撤销 · 播放栏「片段原声 /
                工程混音」可实时 A/B 对比
              </small>
            </div>

            <div className="asmr-presets" role="list" aria-label="ASMR 专属预设">
              {presets.map((preset) => {
                const isSelected = cfg.preset === preset.id;
                const isRec =
                  analysis?.quality.recommendedPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-preset={preset.id}
                    className={
                      "asmr-preset-card" + (isSelected ? " active" : "")
                    }
                    onClick={() => selectPreset(preset)}
                  >
                    <div className="asmr-preset-head">
                      <strong>{preset.shortName}</strong>
                      <span className="asmr-preset-tag">
                        {isRec ? "推荐起点" : preset.tag}
                      </span>
                    </div>
                    <small>{preset.summary}</small>
                    <div className="asmr-preset-meta mono">
                      NR {preset.config.denoiseDb}dB · HPF{" "}
                      {preset.config.highpassHz}Hz ·{" "}
                      {preset.config.targetLufs} LUFS
                    </div>
                  </button>
                );
              })}
            </div>

            {activePresetObj && (
              <div className="asmr-preset-notes">
                <strong>{activePresetObj.name} 核心要点：</strong>
                <ul>
                  {activePresetObj.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="asmr-sliders">
              <label className="asmr-slider-item">
                <span>
                  降噪幅度
                  <em className="mono">{cfg.denoiseDb} dB</em>
                </span>
                <input
                  aria-label="降噪幅度"
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={cfg.denoiseDb}
                  onChange={(e) =>
                    patchCfg({ denoiseDb: Number(e.target.value) })
                  }
                />
                <small>0–12 dB · 仅轻度衰减稳态底噪，严禁强噪声门</small>
              </label>

              <label className="asmr-slider-item">
                <span>
                  高通滤波
                  <em className="mono">{cfg.highpassHz} Hz</em>
                </span>
                <input
                  aria-label="高通滤波"
                  type="range"
                  min={20}
                  max={120}
                  step={5}
                  value={cfg.highpassHz}
                  onChange={(e) =>
                    patchCfg({ highpassHz: Number(e.target.value) })
                  }
                />
                <small>20–120 Hz · 零相位联动滤除低频震动与麦架共振</small>
              </label>

              <label className="asmr-slider-item">
                <span>
                  动态压缩比
                  <em className="mono">{cfg.compressionRatio.toFixed(1)} :1</em>
                </span>
                <input
                  aria-label="动态压缩比"
                  type="range"
                  min={1}
                  max={3}
                  step={0.1}
                  value={cfg.compressionRatio}
                  onChange={(e) =>
                    patchCfg({
                      compressionRatio: Number(
                        Number(e.target.value).toFixed(1),
                      ),
                    })
                  }
                />
                <small>1.0–3.0 :1 · 温和收敛突刺，不拍扁微细节</small>
              </label>

              <label className="asmr-slider-item">
                <span>
                  真峰值目标
                  <em className="mono">{cfg.truePeakDb} dBTP</em>
                </span>
                <input
                  aria-label="真峰值目标"
                  type="range"
                  min={-8}
                  max={-1}
                  step={1}
                  value={cfg.truePeakDb}
                  onChange={(e) =>
                    patchCfg({ truePeakDb: Number(e.target.value) })
                  }
                />
                <small>-8 至 -1 dBTP · 耳机近耳安全护栏，防爆音惊醒</small>
              </label>

              <label className="asmr-slider-item">
                <span>
                  整体响度目标
                  <em className="mono">{cfg.targetLufs} LUFS</em>
                </span>
                <input
                  aria-label="整体响度目标"
                  type="range"
                  min={-32}
                  max={-14}
                  step={1}
                  value={cfg.targetLufs}
                  onChange={(e) =>
                    patchCfg({ targetLufs: Number(e.target.value) })
                  }
                />
                <small>-32 至 -14 LUFS · ASMR 舒适区 -26 至 -21 LUFS</small>
              </label>

              <label className="asmr-slider-item">
                <span>
                  剪辑交叉淡化
                  <em className="mono">{cfg.crossfadeMs} ms</em>
                </span>
                <input
                  aria-label="剪辑交叉淡化"
                  type="range"
                  min={0}
                  max={1000}
                  step={5}
                  value={cfg.crossfadeMs}
                  onChange={(e) => {
                    const ms = Number(e.target.value);
                    patchCfg({ crossfadeMs: ms });
                    setLoopCrossfadeMs(ms);
                  }}
                />
                <small>0–1000 ms · 同时作为无缝循环默认交叉淡化参考</small>
              </label>
            </div>

            <div className="asmr-guards">
              <div className="asmr-guards-head">
                <ShieldCheck size={14} aria-hidden="true" />
                <strong>ASMR 三大核心保护开关</strong>
              </div>
              <div className="asmr-guard-checks">
                <label>
                  <input
                    type="checkbox"
                    checked={cfg.protectBinaural}
                    onChange={(e) =>
                      patchCfg({ protectBinaural: e.target.checked })
                    }
                  />
                  <span>保护原始双耳立体声</span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={cfg.preserveSilence}
                    onChange={(e) =>
                      patchCfg({ preserveSilence: e.target.checked })
                    }
                  />
                  <span>保留自然停顿与留白</span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={cfg.preserveTransients}
                    onChange={(e) =>
                      patchCfg({ preserveTransients: e.target.checked })
                    }
                  />
                  <span>保护有效瞬态与触发音</span>
                </label>
              </div>
            </div>

            <details
              className="asmr-spatial-box"
              open={cfg.preset === "binaural" || !!cfg.spatial?.enabled}
            >
              <summary>
                可选空间定位（双耳 3D 方位角 / 距离）
                <small> · 已有真实双耳录音默认关闭重复空间化</small>
              </summary>
              <div className="asmr-spatial-body">
                <label className="asmr-spatial-toggle">
                  <input
                    type="checkbox"
                    checked={!!cfg.spatial?.enabled}
                    onChange={(e) =>
                      patchSpatial({ enabled: e.target.checked })
                    }
                  />
                  <span>
                    启用单声源空间定位（仅在关闭上方「保护原始双耳立体声」时生效，避免对已有双耳录音重复叠加
                    HRTF）
                  </span>
                </label>
                <div className="asmr-sliders compact">
                  <label className="asmr-slider-item">
                    <span>
                      方位角 Azimuth
                      <em className="mono">
                        {(cfg.spatial?.azimuth ?? 0) > 0 ? "+" : ""}
                        {cfg.spatial?.azimuth ?? 0}°
                      </em>
                    </span>
                    <input
                      aria-label="空间方位角"
                      type="range"
                      min={-90}
                      max={90}
                      step={5}
                      disabled={!cfg.spatial?.enabled || cfg.protectBinaural}
                      value={cfg.spatial?.azimuth ?? 0}
                      onChange={(e) =>
                        patchSpatial({ azimuth: Number(e.target.value) })
                      }
                    />
                    <small>-90° 左耳 · 0° 正中 · +90° 右耳</small>
                  </label>
                  <label className="asmr-slider-item">
                    <span>
                      声源距离 Distance
                      <em className="mono">
                        {(cfg.spatial?.distance ?? 1.0).toFixed(1)} m
                      </em>
                    </span>
                    <input
                      aria-label="空间距离"
                      type="range"
                      min={0.5}
                      max={3.0}
                      step={0.1}
                      disabled={!cfg.spatial?.enabled || cfg.protectBinaural}
                      value={cfg.spatial?.distance ?? 1.0}
                      onChange={(e) =>
                        patchSpatial({
                          distance: Number(Number(e.target.value).toFixed(1)),
                        })
                      }
                    />
                    <small>0.5 m 贴耳近场 · 1.0 m 标准 · 3.0 m 远场柔和</small>
                  </label>
                </div>
              </div>
            </details>

            <details className="asmr-json-box">
              <summary>当前参数配置 JSON 预览</summary>
              <pre className="asmr-json-pre mono">{exportJson}</pre>
            </details>

            <p className="asmr-disclaimer">
              提示：以上参数为 ASMR 建议起点，非强制标准；请保留原素材，并在时间轴使用「工程混音
              / 片段原声」进行等响度 A/B 试听微调。
            </p>

            <div className="asmr-actions">
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={applyToClip}
              >
                {busy ? (
                  <LoaderCircle
                    size={14}
                    className="spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Sparkles size={14} aria-hidden="true" />
                )}
                应用到当前片段
              </button>
              <button
                type="button"
                disabled={busy || !targetClip.asmr}
                onClick={clearOptimization}
              >
                <Trash2 size={14} aria-hidden="true" />
                禁用/清除优化
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void copyConfigJson()}
              >
                {copied ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Copy size={14} aria-hidden="true" />
                )}
                {copied ? "已复制配置 JSON" : "复制优化配置 JSON"}
              </button>
            </div>
          </div>
        ) : (
          <div className="asmr-section">
            <div className="asmr-analyze-bar">
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => runAnalysis("raw")}
              >
                {busy ? (
                  <LoaderCircle
                    size={14}
                    className="spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Activity size={14} aria-hidden="true" />
                )}
                分析当前片段
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runAnalysis("auto")}
              >
                <ShieldCheck size={14} aria-hidden="true" />
                质检当前效果
              </button>
              {analysis && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => commitTagsToTimeline(analysis.markers)}
                >
                  <Tag size={14} aria-hidden="true" />
                  将分析标记显示到时间轴（{analysis.markers.length}）
                </button>
              )}
              {targetClip.asmrTags && targetClip.asmrTags.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => commitTagsToTimeline(null)}
                >
                  清除时间轴标记
                </button>
              )}
            </div>

            {analysis ? (
              <>
                <div className="asmr-metrics-grid">
                  <div className="asmr-metric-card">
                    <small>格式 / 声道</small>
                    <strong className="mono">
                      {(analysis.metrics.sampleRate / 1000).toFixed(1)} kHz ·{" "}
                      {analysis.metrics.channels === 2
                        ? "立体声"
                        : `${analysis.metrics.channels} 声道`}
                    </strong>
                  </div>
                  <div className="asmr-metric-card">
                    <small>估算整体响度</small>
                    <strong className="mono">
                      {analysis.metrics.lufs.toFixed(1)} LUFS
                    </strong>
                  </div>
                  <div className="asmr-metric-card">
                    <small>真峰值 True Peak</small>
                    <strong
                      className={
                        "mono" +
                        (analysis.metrics.truePeakDb > -2.5 ? " warn-txt" : "")
                      }
                    >
                      {analysis.metrics.truePeakDb.toFixed(1)} dBTP
                    </strong>
                  </div>
                  <div className="asmr-metric-card">
                    <small>稳态噪声底</small>
                    <strong className="mono">
                      {analysis.metrics.noiseFloorDb.toFixed(1)} dBFS
                    </strong>
                  </div>
                  <div className="asmr-metric-card">
                    <small>立体声相关性</small>
                    <strong className="mono">
                      {analysis.metrics.stereoCorrelation.toFixed(2)}
                    </strong>
                  </div>
                  <div className="asmr-metric-card">
                    <small>左右声道差</small>
                    <strong className="mono">
                      {analysis.metrics.channelBalanceDb >= 0 ? "+" : ""}
                      {analysis.metrics.channelBalanceDb.toFixed(1)} dB
                    </strong>
                  </div>
                </div>

                <div className="asmr-quality-box">
                  <div className="asmr-quality-head">
                    <div>
                      <strong>
                        ASMR 质量检查报告（{analysis.mode === "processed" ? "优化后" : "原声"}
                        · 评分 {analysis.quality.score}/100）
                      </strong>
                      <small>{analysis.quality.recommendedReason}</small>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const rec = presets.find(
                          (p) => p.id === analysis.quality.recommendedPreset,
                        );
                        if (rec) {
                          selectPreset(rec);
                          setTab("config");
                          notify(`已载入推荐预设：${rec.shortName}`);
                        }
                      }}
                    >
                      载入推荐预设：
                      {PRESET_LABELS[analysis.quality.recommendedPreset]}
                    </button>
                  </div>
                  <div className="asmr-checks-list">
                    {analysis.quality.checks.map((chk) => (
                      <div
                        key={chk.id}
                        className={"asmr-check-row " + chk.status}
                      >
                        <span className="asmr-check-icon">
                          {chk.status === "pass" ? (
                            <Check size={13} aria-hidden="true" />
                          ) : chk.status === "warn" ? (
                            <AlertTriangle size={13} aria-hidden="true" />
                          ) : (
                            <XCircle size={13} aria-hidden="true" />
                          )}
                        </span>
                        <div className="asmr-check-text">
                          <div>
                            <strong>{chk.title}</strong>
                            <em className="mono">{chk.value}</em>
                          </div>
                          <small>
                            {chk.detail}
                            {chk.suggestion ? ` 建议：${chk.suggestion}` : ""}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="asmr-markers-box">
                  <div className="asmr-markers-head">
                    <strong>
                      触发音与异常分段标记（点击任一条目定位播放头）
                    </strong>
                    <div className="asmr-cat-filters">
                      <button
                        type="button"
                        className={markerFilter === "all" ? "on" : ""}
                        onClick={() => setMarkerFilter("all")}
                      >
                        全部 {analysis.markers.length}
                      </button>
                      {(
                        [
                          "anomaly",
                          "whisper",
                          "tapping",
                          "brushing",
                          "loopable",
                          "silence",
                        ] as AsmrTagCategory[]
                      ).map((cat) => {
                        const count = analysis.summary[cat] ?? 0;
                        if (count === 0) return null;
                        return (
                          <button
                            key={cat}
                            type="button"
                            className={markerFilter === cat ? "on" : ""}
                            onClick={() => setMarkerFilter(cat)}
                          >
                            <i
                              className="asmr-dot"
                              style={{ background: CATEGORY_META[cat].color }}
                            />
                            {CATEGORY_META[cat].label} {count}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="asmr-markers-list">
                    {filteredMarkers.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={"asmr-marker-item cat-" + m.category}
                        onClick={() => jumpToMarker(m)}
                      >
                        <i
                          className="asmr-dot"
                          style={{
                            background: CATEGORY_META[m.category].color,
                          }}
                        />
                        <span className="asmr-marker-cat">{m.label}</span>
                        <span className="asmr-marker-time mono">
                          {clock(
                            Math.round((m.timelineStart ?? m.start) * RATE),
                          )}{" "}
                          –{" "}
                          {clock(Math.round((m.timelineEnd ?? m.end) * RATE))}
                        </span>
                        <span className="asmr-marker-note">{m.note}</span>
                        <span
                          className={
                            "asmr-marker-conf mono" +
                            (m.needsReview ? " review" : "")
                          }
                          title={
                            m.needsReview
                              ? "低置信度检测，建议人工试听确认"
                              : "信号特征置信度"
                          }
                        >
                          {Math.round(m.confidence * 100)}%
                          {m.needsReview ? " 待审" : ""}
                        </span>
                        <Play size={12} aria-hidden="true" />
                      </button>
                    ))}
                    {!filteredMarkers.length && (
                      <p className="hint">该分类下暂无检出片段</p>
                    )}
                  </div>
                </div>
                <p className="asmr-disclaimer">{analysis.disclaimer}</p>
              </>
            ) : (
              <div className="asmr-empty-analysis">
                <Activity size={24} aria-hidden="true" />
                <p>
                  点击上方<strong>「分析当前片段」</strong>
                  ，对片段真实音频做信号级检测：输出响度、真峰值、噪声底、双耳声道相关性、质量检查建议，以及耳语/敲击/摩擦/留白/异常尖峰/可循环分段标记。
                </p>
              </div>
            )}

            <div className="asmr-loop-box">
              <div className="asmr-loop-head">
                <Repeat2 size={15} aria-hidden="true" />
                <strong>无缝循环素材生成（等功率交叉淡化）</strong>
              </div>
              <div className="asmr-loop-controls">
                <label>
                  循环次数
                  <input
                    aria-label="循环次数"
                    type="number"
                    min={2}
                    max={16}
                    value={loopRepeats}
                    onChange={(e) =>
                      setLoopRepeats(
                        Math.max(2, Math.min(16, Number(e.target.value) || 2)),
                      )
                    }
                  />
                </label>
                <label>
                  交叉淡化（ms）
                  <input
                    aria-label="循环交叉淡化毫秒"
                    type="number"
                    min={0}
                    max={1000}
                    step={10}
                    value={loopCrossfadeMs}
                    onChange={(e) =>
                      setLoopCrossfadeMs(
                        Math.max(
                          0,
                          Math.min(1000, Number(e.target.value) || 0),
                        ),
                      )
                    }
                  />
                </label>
                <label className="asmr-loop-check">
                  <input
                    type="checkbox"
                    checked={loopAddTimeline}
                    onChange={(e) => setLoopAddTimeline(e.target.checked)}
                  />
                  <span>生成后加入时间轴</span>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={generateSeamlessLoop}
                >
                  <Repeat2 size={14} aria-hidden="true" />
                  生成无缝循环素材
                </button>
              </div>
              {loopResult && (
                <div className="asmr-loop-result">
                  <Check size={14} aria-hidden="true" />
                  <span>
                    已生成 <strong>{loopResult.asset.name}</strong>（
                    {loopResult.durationSec}s · 衔接校验
                    {loopResult.seamCheck.passed ? "通过" : "请复听"} · 最大跳变{" "}
                    {loopResult.seamCheck.maxJumpDb} dB）
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {busy && busyLabel && (
          <div className="busy">
            <LoaderCircle size={14} aria-hidden="true" />
            <span>{busyLabel}</span>
          </div>
        )}

        {error && (
          <div role="alert" className="error-box">
            <p className="error">{error}</p>
            {retryFn && (
              <button
                type="button"
                className="retry-btn"
                disabled={busy}
                onClick={() => {
                  const fn = retryFn;
                  setBaseRev(liveRev);
                  void wrap("按最新版本重试…", fn, liveRev);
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
