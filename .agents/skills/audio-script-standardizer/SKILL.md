---
name: audio-script-standardizer
description: 校验音声、广播剧与 ASMR 台本是否符合录音与后期剪辑制作规范；若不符合则按 Markdown 标准方案（v1.1）非破坏性改写为四轨制作台本，并直接衔接 AI Audio Studio 多轨剪辑工作流。
---

# audio-script-standardizer

本 Skill 负责把控从“文学台本”到“可录音、可多轨剪辑的制作台本（Production Script）”的入口关。**核心原则：先检后改、非破坏性输出、绝不篡改原剧情与人物核心情绪。**

完整标准、视觉词转译词典、参数对照表与复制即用空白模板见 [音声台本录音剪辑化改写标准方案 v1.1](references/standard-spec.md)。

---

## 一、核心工作流（先检后改、闭环验证）

### 步骤 1：自动规范体检

拿到任何台本文件后，先运行随附的零依赖 Python 校验脚本（支持 Windows PowerShell 与跨平台 UTF-8）：

```powershell
# 使用仓库初始化后的 Python（或本机 Python 3）
.\.venv\Scripts\python.exe .agents/skills/audio-script-standardizer/scripts/check_script.py "<台本路径>" --json
```

根据退出码与 JSON 字段决定下一步：

- **退出码 `0`（`conforming: true`）**：台本已符合制作台本规范。**不要做破坏性重写**；若仅有少量 `warnings`（如单行略长），可向制作者简要提示后，直接进入录音、选材或 AI Audio Studio 多轨剪辑。
- **退出码 `2`（`conforming: false`）**：读取 `errors` 与 `warnings` 列表（含行号、错误码与改写建议），向制作者简明说明缺口，立即进入**步骤 2：六步改写**。
- **退出码 `1`**：核对文件路径与 UTF-8 编码。

---

### 步骤 2：六步改写为标准制作台本（v1.1）

严格保留原文学稿的剧情事件、人物设定与情绪走向，按以下六步改写（细则与示例见 [standard-spec.md](references/standard-spec.md)）：

1. **第一步：画声场地图**
   - 按物理空间变化、听觉密度突变或情绪阶段切分场次 `## [SC-01] 场次名`，并在场次头下方用引用块写明 `空间与动线`、`麦距基准`、`听觉密度`。
   - 锁定听众双耳坐标（POV），使用 4 档麦距（远/中/近/贴耳）与 3 档声像（左/中/右）。
   - **多人对话扩展**：使用 `【角色名】（情绪/语气 · 麦距 · 声像）台词`，禁止用英文方括号 `[角色名]`。
   - **ASMR / 双耳 3D 扩展**：在麦距与声像处显式标出 `左耳L`、`右耳R`、`左耳L→右耳R`、`双耳环绕`。
2. **第二步：四轨分层拆解（直接映射 AI Audio Studio 轨道）**
   - `01 VO`（`dialogue`）：台词正文 + `（）` CV 表演与口腔副语言；
   - `02 AMB`（`ambience`）：`> [AMB | IN/HOLD/DUCK/OUT/NONE | 淡变时长] 描述`，坚持**物理隔断 + 克制原则**（安静室内沿用原录音 Room Tone，不铺假底噪），确保有进必有出；
   - `03 SFX`（`foley` / `sfx`）：四段式 `[SFX | 触发时机 | 方位/距离 | 声音描述]`，执行**四象限筛选**（留叙事刚需与空间锚点、删噪音冗余）与**视觉词转译**（严禁在 `[]` 中残留 `摆手/微笑/盯着/亮起/脸红/眨眼/点头/歪头` 等纯视觉无声动作）；
   - `04 BGM`（`bgm`）：`> [BGM | IN/HOLD/DUCK/OUT/NONE | 淡变时长] 描述`，严格区分**戏内声源（远置克制 `-40 ~ -46 dBFS RMS`）**与**戏外配乐（宁缺毋滥、有进必有出）**；
   - **红线分工**：口腔/呼吸动作归 CV 写在 `（）`；道具/脚步/门/键鼠/提示音归后期写在 `[SFX]`，录音时 CV 手不碰桌椅。
3. **第三步：声音间隔量化**
   - 用听众隐性台词反推公式 `留白秒数 = 隐性台词字数 / 4.5 + 0.4s`，结合 L1（0.3–0.6s）至 L5（3.0–6.0s）五级标尺，写清 `[PAU: Xs | 留白原因/隐性台词]`。
4. **第四步：声词时序锚定**
   - 每个 `[SFX]` 必须从 4 类时序锚点中选择：`句前触发`（早于反应词 0.2–0.5s）、`句中压点`（边说边做）、`句尾衔接`（先词后声）、`句底铺垫`（并行低 12–18 dB）。
5. **第五步：听觉密度与混音基线（含 Room Tone 纪律）**
   - 在 `## 0. 制作总览` 明确声学基线：
     - **常规剧情音声**：综合响度 `-18 ~ -20 LUFS-I`，真峰值 `<= -1.5 dBTP`；
     - **ASMR / 贴耳助眠模式**：联动 [asmr-audio-optimizer](../asmr-audio-optimizer/SKILL.md)，目标 `-23 LUFS`（常见 `-21 ~ -26 LUFS`）、真峰值 `<= -3 dBTP`（助眠 `-4 dBTP`），默认开启 `protectBinaural` / `preserveSilence` / `preserveTransients` 三大保护原则，禁用强噪声门与播客级 `-16 LUFS` 标准化。
   - **强制 Room Tone 纪律**：开录前静默录制 10–15s 纯房间底声；后期所有剪口与间隔以原房间底声交叉淡化衔接，**严禁插入死寂零电平**。
6. **第六步：非破坏性落盘与复检闭环**
   - 将改写结果另存为新文件（推荐 `<原名>_制作台本.md`），**绝不覆盖原文学稿**。
   - 保证台词按气口拆行（单行建议不超过 60 字），并在文末补齐：
     - `## 附录 A：分场声学与节奏总控表`
     - `## 附录 B：后期音效素材清单（SFX Cue Sheet）`
   - 再次运行 `check_script.py "<原名>_制作台本.md" --json`，直到退出码为 `0`（`conforming: true`）为止。

---

## 二、与 AI Audio Studio 工作台及其他 Skill 的衔接

台本通过检验（退出码 `0`）后，直接按以下链路进入后期多轨制作：

1. **对白对齐与降噪精修**：
   - 实录对白入轨后，用 [whisperx](../whisperx/SKILL.md) 对完整原录音做词级强制对齐，并执行 `studio.cmd map-transcript` 映射到已剪片段。
   - 常规剧情对白用 [deepfilternet](../deepfilternet/SKILL.md) 生成独立 48 kHz 降噪分轨，等响度对听句尾后再用 `studio.cmd replace-source` 局部换源。
   - ASMR / 贴耳耳语或双耳录音改用 [asmr-audio-optimizer](../asmr-audio-optimizer/SKILL.md)（`studio.cmd asmr-analyze` → `asmr-apply` → `asmr-quality`），保护自然停顿、呼吸与双耳相位。
2. **按 `[PAU]` 精修节奏与留白**：
   - 实录停顿短于台本 `[PAU: Xs]` 时，使用 `studio.cmd insert-gap`（全轨或 `--track dialogue` 单轨）拉出目标秒数，并在空白处铺设原录音 10–15s Room Tone 做短交叉淡化。
   - 误读、重录或过长口癖使用 `studio.cmd ripple-delete` 或 `studio.cmd close-gap` 收拢，避免破坏后续多轨同步。
3. **按附录 B（SFX Cue Sheet）寻源、署名与落轨**：
   - 结合 [sound-search](../sound-search/SKILL.md)、[free-audio](../free-audio/SKILL.md)（下载后执行 `studio.cmd import-asset <路径> --free-audio` 保留署名）或场景类 ASMR 专用 [asmr-foley-designer](../asmr-foley-designer/SKILL.md) 准备素材。
   - 按 48,000 samples/s 整数采样网格与 4 类 `[SFX]` 时序锚点，通过 [audio-director](../audio-director/SKILL.md) 与 [audio-editor](../audio-editor/SKILL.md) 精准落轨，并按 `> [AMB]` / `> [BGM]` 控制淡入、闪避与淡出。
   - 终混复听后，由 [audio-render](../audio-render/SKILL.md) 固定 revision 导出 24-bit WAV 母带、等长分轨、OTIO 与 `licenses` 版权清单。

---

## 三、校验脚本常见退出码与错误码速查

| 退出码 | 含义 | 处理动作 |
| :---: | :--- | :--- |
| `0` | 符合规范（0 error） | 直接进入录音或工作台多轨剪辑 |
| `2` | 存在结构/语法缺口 | 按 JSON `errors` 逐条改写为 `<原名>_制作台本.md` 后复检 |
| `1` | 参数错误或文件不可读 | 检查路径与 UTF-8 编码 |

核心错误码：`missing_overview`、`missing_room_tone_rule`、`missing_four_track_baseline`、`missing_scenes`、`missing_scene_space`、`missing_scene_mic_distance`、`missing_scene_density`、`visual_word_in_brackets`、`visual_sfx_description`、`nonstandard_bracket_tag`、`invalid_sfx_format`、`invalid_sfx_timing`、`missing_pau_markers`、`invalid_pau_duration`、`missing_pau_reason`、`unclosed_amb`、`unclosed_bgm`、`missing_appendix_a`、`missing_appendix_b`。
