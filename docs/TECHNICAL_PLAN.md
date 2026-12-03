# AI Audio Studio 技术方案

工作台面向对白主导的有声剧、口播和节目制作。人用时间轴试听、调整和确认剪点，外部 Codex 或其他 Agent 在自己的会话里读台本、选素材、提交剪辑。两者共享同一个工程和版本号。Windows 本机从零启动、载入素材及导出的命令见 [README](../README.md)。

## 制作首选方案

下表保留本项目约定的八项选型。开始制作时，Agent 先查看本机可用的 Skill、模型和音库，再用 `studio.cmd skills` 核对工作台提供的接口。外部工具负责产生剪辑决定、带时码的文字或新的音频文件，工作台负责登记素材、跟踪版本和复现混音。

| 模块 | 首选方案 | 何时使用，以及如何接入当前工程 |
| --- | --- | --- |
| AI 调度 | Claude Code / Codex | 在外部会话读台本、录音清单和 `AGENTS.md`，按需调用工具。用 `studio.cmd read` 获取真实工程状态，以当前 revision 提交编排。 |
| 剪辑 Skill | `ffmpeg-skill` | 用于探测、取音流、裁切和拼接。可用时间轴表达的剪辑，交给仓库内的 `audio-editor` 写成源入点、源出点及成片起点；需要解码转换时，外部 Skill 输出新媒体，再作为素材引用。 |
| 后期 Skill | `audio-production-skill` | 用于制定和执行人声修整、均衡、压缩及多轨后期。可直接调节的增益和淡化写入时间轴；外部效果链可输出等时长处理分轨，在工作台与原声等响度对听。 |
| 声效搜索 Skill | `free-audio` | 按剧情中的动作或空间找拟音、环境和配乐。使用外部 Skill 时，同时取回音频、来源和署名记录；仓库内的 `sound-search` 也能匹配本地候选并检索 Openverse/Freesound。[free-audio 上游说明](https://github.com/MichaelBarney/agent-skills) |
| 本地声效库 | Sonniss + CC0 素材 | 将已取得的声库保存在制作机，按本次需要选取文件导入。Sonniss GDC 合集填写对应批次的 Sonniss 许可；标明 CC0 的素材填写其 CC0 声明与来源，分别保存依据。[Sonniss GDC 合集许可](https://sonniss.com/gdc-bundle-license/) |
| 人声识别 | WhisperX | 随仓 Skill 在独立环境运行 ASR 和强制对齐，输出带源文件哈希的词句时码。用 `map-transcript` 对应到已剪片段；说话人区分按需启用。工作台界面另提供 faster-whisper 片段识别。[WhisperX 入口](../.agents/skills/whisperx/SKILL.md) |
| 音频降噪 | DeepFilterNet | 随仓 Skill 调用校验过的 DeepFilterNet3 引擎，将对白写入新的 WAV，补偿延迟并校验长度。经对听后可通过 `replace-source` 替换选中片段。已有 FFmpeg 频谱降噪开关保持独立。[DeepFilterNet 入口](../.agents/skills/deepfilternet/SKILL.md) |
| 混音 | FFmpeg + Pedalboard | 已接入工作台。FFmpeg 负责解码、重采样、部分处理和编码，Pedalboard 参与增益处理，NumPy 完成声像、淡化、闪避和叠加。用 `audio-render` 固定工程版本导出，再读回母带和分轨。 |

### 外部成果怎样回到工作台

1. **确定 Skill 版本。** 仓库分发十三个项目级 Skill（保留原有十个制作/工作台 Skill 与 `asmr-audio-optimizer`、`asmr-foley-designer`，新增 `audio-script-standardizer` 台本规范化入口）。剪辑与后期使用随仓固定的 kajisho5 配套实现；`audio-production-skill/run.py` 自动定位相邻的 `ffmpeg-skill`。`free-audio` 使用 Node.js；`audio-script-standardizer` 仅依赖 Python 标准库；WhisperX 独立安装语音运行环境，DeepFilterNet 拉取固定版本的 CPU 引擎和模型。按本地 `SKILL.md` 选用参数，记录版本和产物路径。通过 `studio.cmd import-asset` 将处理文件登记到素材库，衍生文件可用 `--derived-from` 带入原素材授权，在线音效使用 `--free-audio`。[版本、许可证与本仓改动](LICENSES.md#随仓分发的-agent-skill) · [项目 Skill](../AGENTS.md)
2. **保留识别的时间基准。** WhisperX 分析完整原录音时，先把词的源时间换成 `round(源秒 × 48000)`，仅处理与片段 `[sourceIn, sourceOut)` 相交的区间。成片坐标为 `start + 源采样点 - sourceIn`。例如片段使用源 12–18 秒并放在成片 30 秒，源第 14.25 秒的词对应成片 32.25 秒。识别输入若是截取的小段，先补上这段在源文件中的偏移。缺少对齐时间、多人抢话或说话人存疑的位置留作听审。[WhisperX 对齐与分人说明](https://github.com/m-bain/whisperX)
3. **检查处理分轨的对齐。** DeepFilterNet 或后期 Skill 输出单独的处理文件，保留全轨处理或截取区间的原始起点。用 ffprobe 核对声道、采样率和时长，并在开头及结尾对比可辨认的辅音或瞬态。发现固定延迟时先量出偏移，再补偿并复核；首尾偏移不一致时检查导出时钟。把处理版注册为新素材，原版和处理版交替独奏，以相近响度听句尾、齿音和房间底声，正式混音只启用选定版本。
4. **把声效及出处一起登记。** `free-audio` 下载的文件或 Sonniss/CC0 本地素材，通过 `POST /api/assets/path` 传入绝对文件路径及 `attribution` 中的作者、提供方、来源、许可和许可链接。使用返回的素材 `id` 将片段放到实际轨道，再导出 `licenses` 核对所用条目。Sonniss 原声文件的独立分发受其条款限制；交接工程源媒体时按具体素材取得时的许可处理。[工作台导入示例](../README.md) · [Sonniss 许可](https://sonniss.com/gdc-bundle-license/)

## 当前工作台架构

| 环节 | 当前实现 | 设计依据 |
| --- | --- | --- |
| 多轨界面 | React、TypeScript、Vite；Waveform Playlist 读取 BBC 峰值并在片段内部绘制波形 | 按可见源区间绘制长录音；缩放、裁剪或移动后波形仍与对应片段对齐 |
| 监听 | Web Audio API 的 AudioContext 按同一时钟播放服务端返回的短 PCM 块 | 用户听到的工程混音与导出共用处理逻辑；另提供片段原声对照。Tone.js 随前端依赖锁定 |
| 工程操作 | Python、FastAPI、Uvicorn；本机 HTTP 负责读取与提交，WebSocket 通知已打开的工作台 | 浏览器、命令行和外部 Agent 使用同一套校验及撤销记录 |
| 存储 | SQLite 登记素材和来源；每个工程用 timeline.json 保存轨道、片段、媒体引用及混音状态 | 同一个源文件可以被多个剪点引用。Git 保存工具和 Skill，制作工程与音频保存在本机数据目录 |
| 音频处理 | ffprobe 探测音流；FFmpeg 解码、重采样、降噪并测量响度；Pedalboard 处理增益；NumPy 执行声像、淡化、叠加和 BGM 闪避 | 在 48 kHz 双声道采样网格上处理，支持从任意剪点开始预听、全片导出及等长分轨 |
| 识别与交换 | faster-whisper 可使用本地模型识别选中片段，返回成片时间；OpenTimelineIO 输出工程交换文件 | 转写用于定位对白；OTIO 交付剪辑结构，WAV 和分轨交付本机处理后的音色与混音 |

界面采用上下布局，上方为可折叠素材库和紧凑播放栏，下方为多轨时间轴。最初方案中的视频预览、MP4 视频导出与内置 AI 聊天已从产品范围中移除。带音轨的视频容器可作为声音来源。对白、环境、拟音、特效、配乐为新建工程的五种默认用途，同类轨道可以重复添加。

首选方案之外，原方案还保留了 Demucs（声源分离）、Pydub（脚本处理）、Silero VAD（语音活动检测）和 Audacity（人工波形检查）等工具。制作需要它们时，可按上面的媒体或时码交接方式使用。

## 工程模型与协同

- **时钟。** `start` 是成片起点，`sourceIn`、`sourceOut` 是源媒体在 48 kHz 网格上的区间，右端点不包含在内。时长等于 `sourceOut - sourceIn`。例如使用录音第 2 到第 5 秒、放在成片第 10 秒，对应 `sourceIn=96000`、`sourceOut=240000`、`start=480000`。44.1 kHz 原件也用同样的换算。CLI 的 `move --at` 和 `split --at` 接受成片秒数。
- **身份与位置。** 工程、轨道、素材和片段各有 ID，轨名与显示顺序可以变动。编排前读取实际 ID。同轨框选或多选后，`clips.move` 使用片段 ID 列表及一个采样偏移量，使相对间距和源剪口保持一致。
- **版本。** 先读工程和 `revision`，将一次有意义的修改作为一组操作提交。服务校验、原子保存，并广播新快照；一次撤销即可还原整组修改。HTTP 409 表示有人已编辑，CLI 退出码为 3。重新读取并比较受影响片段，依据新状态重算受影响的操作。[Agent 接口说明](../AGENTS.md)
- **保存与交接。** `timeline.json` 引用源媒体，可保存最多 40 次撤销状态。另存后从副本恢复会创建新的工程 ID 与版本序列。跨机器交接时同时准备引用到的媒体文件，保持相对目录关系并验证能重新打开；跨盘的绝对引用需在目标机重新定位。工程归档可附母带、分轨和素材来源 CSV。

## 从台本到交付

| 阶段 | 使用的 Skill | 具体操作与检查点 |
| --- | --- | --- |
| 0. 台本规范化 | audio-script-standardizer | 收到任何来稿先运行 `check_script.py --json` 校验；退出码为 `0` 直接进入下一环节，退出码为 `2` 则按 v1.1 标准方案非破坏性改写为四轨制作台本（保留原稿、映射 `dialogue`/`ambience`/`foley`/`bgm`、量化 `[PAU]` 与四段式 `[SFX]`、明确 Room Tone 与常规/ASMR 混音基线、补齐附录 A/B）并复检至 `0` |
| 1. 盘点 | audio-director、visual-editor | 读标准制作台本、录音与已有分轨，核对版本、时长、声道及起点；已有母带留作对照。按附录 A/B 核对每场可听动作、空间变化和对白线索 |
| 2. 粗剪对白 | audio-editor | 将原始录音引用到对白轨，按台词定位候选片段，保留必要的呼吸、反应及房间底声。在上下文中试听每个剪点；若从已混合分轨恢复剪辑，交叉淡化区只使用一次 |
| 3. 环境与拟音 | sound-search、audio-director | 先从本地库找候选，缺少时检索在线来源。试听后核对时长、音色和许可，再把真实素材 ID 对齐具体动作。连续空间使用跨越对白的环境底声，场景切换处才改变房间声或室外声 |
| 4. 混音与复核 | audio-editor、visual-editor | 以对白为参照调环境、拟音和音乐。循环监听句尾和下句开头，检查噪声是否突然消失、环境是否在停顿时突起。先调静态增益，再按需要启用降噪、淡化或 BGM 闪避；对照原声判断处理强度 |
| 5. 导出与交接 | audio-render | 固定已确认的 revision 输出 WAV 母带、所需的 MP3、等长 WAV 分轨、OTIO 和来源清单。读回实际产物，核对时长、声道、代表性剪点、最终响度与峰值。记录工程 ID、版本、文件路径及仍需人工听审的位置 |

片段响度标准化使用实测响度与真峰值计算增益，内建目标为 −16 LUFS、峰值上限 −1 dBTP。多轨叠加会改变最终读数，应在交付的完整混音上再次测量，并按具体发布要求复核。OTIO 可在其他剪辑工具继续编排；应用专有的效果参数写入元数据，跨软件对音色有严格要求时同时交付渲染分轨。

## ASMR 专属音频优化架构

ASMR 优化引擎位于 `backend/asmr.py`，在纯 `NumPy + Pedalboard + FFmpeg` 离线环境下完整运行（不引入重型强制依赖，若有 `SciPy` 则优雅兼容）：

1. **非破坏性数据模型**：片段可选扩展 `asmr` 配置对象（6 套预设参数、三大保护开关、可选空间定位 `spatial`）与 `asmrTags` 触发音/异常分段数组（按源秒数记录，支持片段移动/裁剪/分割保持对齐，随 `timeline.json` 原子保存与 40 步撤销栈同步）。
2. **双耳相位保护 DSP 链（`render.py` 集成）**：
   - 零相位立体声联动高通滤波（20–120 Hz，零双耳相位漂移）；
   - 有界底噪温和立体声联动频谱降噪（0–12 dB，结合谱通量瞬态保护，严禁强噪声门与静段归零；`whisper` 附动态齿音柔化，`satisfying` 附温和纹理微细节）；
   - 慢启动 Pedalboard 温和动态压缩（1.0–3.0:1，`preserveTransients=true` 时 35 ms 慢启动保护敲击/摩擦起音）；
   - 仅在 `spatial.enabled=true` 且关闭 `protectBinaural` 时启用 Woodworth ITD + ILD + 距离空气衰减空间化，杜绝真实双耳录音重复叠加 HRTF；
   - BS.1770 K 加权响度温和校准（带底噪抬升上限护栏）与 4× 过采样真峰值安全限幅（-8 至 -1 dBTP）。
   - 处理结果按片段源区间与配置哈希缓存于 `cache/`，保证任意播放头跳转试听与全片导出逐帧一致；切至「片段原声」则直接绕过处理链路进行 A/B 对比。
3. **触发音分析、质检与无缝循环**：
   - `POST /api/projects/{pid}/asmr/analyze` 与 `/quality` 计算 LUFS、4× 过采样真峰值、噪声底、双耳相关性与声道差，分段识别 `whisper` / `tapping` / `brushing` / `silence` / `anomaly` / `loopable` 并输出置信度、低置信度待审提示与质量检查建议。
   - `POST /api/projects/{pid}/asmr/loop` 使用等功率余弦/正弦交叉淡化生成无咔哒声 24-bit WAV，校验衔接点跳变并登记为衍生素材，可一键加入时间轴。
4. **前端与外部 Agent 协同**：前端 `AsmrDialog` 通过统一 `ModalShell` 弹出（不占用常规时间轴空间），支持 409 版本冲突一键重试；`Timeline` 在片段底边叠加彩色触发音细条（单击可定位播放头）及标题栏 `ASMR` 徽标；外部 Agent 可直接通过 `studio.cmd asmr-presets / asmr-analyze / asmr-apply / asmr-quality / asmr-loop` 与 `.agents/skills/asmr-audio-optimizer`、`.agents/skills/asmr-foley-designer` 完成端到端 ASMR 制作。

## 依赖、素材许可与验证

前端依赖以 `package-lock.json` 为准，Python 依赖以 `requirements.txt` 为准，可选语音权重的来源与哈希由模型清单记录。FFmpeg 的构建选项、Pedalboard 的 GPL 许可及 waveform-data 的 LGPL 许可在依赖记录中列出。[模型清单](../scripts/models.json) · [依赖版本记录](dependencies.json) · [许可证记录](LICENSES.md)

制作工程须保留实际采用素材的提供方、作者、来源页、许可、许可链接及文件版本。Openverse 的索引和预览可能由不同站点提供；Freesound 的 API 凭证和素材本身的使用权分别核对。本地文件沿用取得素材时的授权依据。归档或交付分轨时，可将源素材明细与工作台按工程使用情况导出的版权 CSV 一并交付。

验收包括时间轴波形与源区间对齐、整组移动后一次撤销、十二轨编辑、界面和外部 CLI 的版本冲突、效果开启/关闭时的 PCM 差异，以及 WAV、MP3、分轨和 OTIO 的读回。Freesound 的授权搜索及 OAuth 原件下载仍需在具备对应凭证的环境复核。[验收记录](ACCEPTANCE.md)
