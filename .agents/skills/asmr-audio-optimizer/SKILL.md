---
name: asmr-audio-optimizer
description: 面向 ASMR 音频的非破坏性专属优化、触发音/异常分段检测、双耳相位保护、无缝循环生成与质量检查闭环。通过 AI Audio Studio 的 studio.cmd asmr-* 与版本化时间轴协同执行。
---

# asmr-audio-optimizer

本 Skill 面向耳语、敲击、解压、摩擦、助眠及双耳 3D 等 ASMR 录音与分轨后期，与普通口播/播客后期严格区分。所有参数与触发音标记非破坏性写入 `timeline.json`，完整支持 `Ctrl+Z` / `studio.cmd undo` 单步撤销与「片段原声 / 工程混音」A/B 对比。

## 一、ASMR 核心处理原则（红线）

1. **严禁默认删除静音或移除呼吸声**：自然停顿、换气与柔和房间底声是 ASMR 沉浸感与节奏的核心，必须默认开启 `preserveSilence: true`。
2. **严禁强噪声门与重度播客人声增强**：硬门限会吞噬刷擦、耳语尾音和微弱触发音，引发“抽吸感”；不要叠加 `-16 LUFS` 播客级响度标准化或高压缩比。
3. **默认保护原始立体声/双耳空间信息**：`protectBinaural: true` 时全程采用**立体声严格联动**与**零相位滤波**，严禁无条件单声道化，严禁对已有双耳（Binaural）录音重复叠加 HRTF / 空间化。
4. **轻度、温和、可回退**：降噪幅度通常控制在 1–4 dB（建议起点，非强制标准），真峰值控制在 -2 至 -4 dBTP 防止突发爆音惊醒听众。
5. **明确区分数值检测与人工听审**：自动触发音检测对低置信度条目（`< 0.72`）自动标注 `needsReview: true`，最终音色与舒适度须以耳机实际试听为准。

## 二、六套 ASMR 专属预设（建议起点）

可通过 `.\studio.cmd asmr-presets` 查询当前服务端的实时预设表：

| 预设 ID | 适用类型 | 降噪 | 高通 | 压缩比 | 真峰值 | 目标响度 | 交叉淡化 | 核心特点 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `whisper` | 耳语型 Whisper | 3 dB | 45 Hz | 1.3:1 | -3 dBTP | -23 LUFS | 120 ms | 保留呼吸与近场质感，动态柔化高频齿音 |
| `tapping` | 敲击型 Tapping | 2 dB | 40 Hz | 1.2:1 | -3 dBTP | -22 LUFS | 40 ms | 慢启动压缩保留清脆瞬态起音，限制异常尖峰 |
| `satisfying` | 解压型 Satisfying | 2 dB | 35 Hz | 1.4:1 | -2 dBTP | -21 LUFS | 60 ms | 温和微细节增强，适合切割、史莱姆、酥脆揉捏 |
| `brushing` | 摩擦型 Brushing | 1 dB | 55 Hz | 1.1:1 | -3 dBTP | -24 LUFS | 200 ms | 禁用强门限防吞细节，高通减手持低频震动 |
| `sleep` | 助眠型 Sleep | 4 dB | 40 Hz | 1.5:1 | -4 dBTP | -26 LUFS | 400 ms | 低响度舒缓，严防突发高音量惊醒，长平滑过渡 |
| `binaural` | 双耳型 3D | 2 dB | 35 Hz | 1.1:1 | -3 dBTP | -23 LUFS | 150 ms | 严格立体声联动保双耳相位，支持按需可选空间定位 |

> **默认三大保护开关**：所有预设默认开启 `protectBinaural: true`、`preserveSilence: true`、`preserveTransients: true`。

## 三、八大功能模块在 AI Audio Studio 中的映射

| 模块 | 职责 | 本仓调用方式 |
| --- | --- | --- |
| `asmr-denoise` | 立体声联动温和频谱降噪（0–12 dB），保留稳态自然底噪与瞬态 | `studio.cmd asmr-apply ... --denoise-db 3 --highpass-hz 45` 或面板滑块 |
| `asmr-trigger-detect` | 识别耳语 `whisper`、敲击 `tapping`、摩擦 `brushing`、留白 `silence`、异常 `anomaly`、可循环 `loopable` | `studio.cmd asmr-analyze $pid $clipId --apply-tags --revision $rev` |
| `asmr-transient` | 慢启动动态与瞬态权重保护，避免拍扁敲击/脆裂起音 | `--preserve-transients true`（配合 `tapping` / `satisfying`） |
| `asmr-spatial` | 仅在非双耳单声源时按需施加 ITD/ILD 与距离高频衰减 | `--protect-binaural false --spatial-enabled true --azimuth -35 --distance 0.8` |
| `asmr-dynamics` | 1.0–3.0:1 温和压缩、-8..-1 dBTP 真峰值护栏与 -32..-14 LUFS 校准 | `--compression-ratio 1.3 --true-peak-db -3 --target-lufs -23` |
| `asmr-loop` | 等功率交叉淡化生成无咔哒声无缝循环 WAV 并校验衔接点 | `studio.cmd asmr-loop $pid $clipId --repeats 3 --crossfade-ms 150 --add-to-timeline --revision $rev` |
| `asmr-layering` | 主体声 / 细节声 / 环境声多轨分层与声像/电平平衡 | 结合 [asmr-foley-designer](../asmr-foley-designer/SKILL.md) 与 `audio-director` / `audio-editor` |
| `asmr-quality-check` | 检测削波、>8 dB 突发跳变、响度舒适度、双耳相关性、低频震动与过度处理风险 | `studio.cmd asmr-quality $pid $clipId --mode auto` |

## 四、空间音频规则

- **真实双耳录音（如 3Dio / 人头麦）**：保持 `protectBinaural: true` 且 `spatial.enabled: false`，严禁重复空间化。
- **单声道拟音/AI 生成干声**：可先确认原始声道数（`asmr-analyze` 返回 `metrics.channels`），再关闭 `protectBinaural` 并启用 `spatial`（`azimuth` 范围 `-90..+90`，`distance` 范围 `0.5..3.0` 米）。

## 五、标准作业与质量检查闭环

```powershell
# 1. 读取工程与目标片段
$doc = .\studio.cmd read $projectId | ConvertFrom-Json
$clipId = $doc.clips[0].id

# 2. 先分析原声：获取声学指标、触发音分段、异常爆音与推荐起点预设
$report = .\studio.cmd asmr-analyze $projectId $clipId --apply-tags --revision $doc.revision | ConvertFrom-Json
$rev = $report.revision

# 3. 按分析结果应用对应 ASMR 预设（支持叠加微调参数）
$applied = .\studio.cmd asmr-apply $projectId $clipId --revision $rev --preset $report.quality.recommendedPreset | ConvertFrom-Json
$rev = $applied.revision

# 4. 质量复检（自动检查优化后渲染结果，确认真峰值与突发跳变受控）
$qa = .\studio.cmd asmr-quality $projectId $clipId --mode auto | ConvertFrom-Json
$qa.quality

# 5. 如需将平稳触发音做成无缝循环素材并入轨
$looped = .\studio.cmd asmr-loop $projectId $clipId --repeats 3 --crossfade-ms 150 --add-to-timeline --revision $rev | ConvertFrom-Json

# 6. 如听审不满意，单步撤销恢复原声
# .\studio.cmd undo $projectId --revision $rev
```

## 六、时间轴数据结构与 API 入口

- 读取 6 套预设：`GET /api/asmr/presets`
- 片段分析：`POST /api/projects/{projectId}/asmr/analyze`（`{"clipId":"...","mode":"raw"}`）
- 效果质检：`POST /api/projects/{projectId}/asmr/quality`（`{"clipId":"...","mode":"auto"}`）
- 无缝循环：`POST /api/projects/{projectId}/asmr/loop`
- 非破坏性写入片段：`POST /api/projects/{projectId}/skills/audio-editor` 的 `clip` 操作支持 `asmr`（配置对象或 `null` 清除）和 `asmrTags`（触发音标记数组或 `null` 清除）。
- 遇到 HTTP 409 版本冲突时，CLI 返回码为 `3` 并附 `currentRevision`，请先 `read` 核对人工编辑后再重提。
