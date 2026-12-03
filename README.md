# AI Audio Studio

本地运行的中文多轨音频工作台，适合对白剪辑、有声剧、播客和配乐后期。人可以在浏览器上剪，Codex 等外部 Agent 可以用命令行编辑同一个工程。源媒体保留在本机，剪点、音量和效果保存在带版本号的时间轴里。

**把这段话和本机素材路径交给编程 Agent 即可开始：**

> 克隆 https://github.com/windssea/ai-audio-studio ，按 README 和 AGENTS.md 在本机初始化。台本在〈台本路径〉，原录音和可用分轨在〈素材目录〉，交付到〈输出目录〉。收到台本后先用 $audio-script-standardizer 校验是否符合录音剪辑规范，不符合时先非破坏性改写为标准制作台本；再盘点素材、按台本建立对白粗剪，继续处理环境、拟音与配乐。保留自然句尾和呼吸，输出可继续编辑的工程、母带和来源清单；把还需要我听审的地方列出时间码。

仓库提供十三个 Codex 项目级 Skill（完整保留原有十个对白/后期/工作台 Skill 与两个 ASMR 专属 Skill，并新增台本规范化入口 `audio-script-standardizer`）。克隆后在仓库根目录启动 Codex，即可先用 `$audio-script-standardizer` 校验并标准化台本，再用 `$whisperx` 对齐对白、`$deepfilternet` 生成降噪分轨，或用 `$asmr-audio-optimizer` / `$asmr-foley-designer` 进行 ASMR 专属优化与拟音编排。台本、录音和节目文件由制作机提供。[Agent 操作约定](AGENTS.md) · [技术方案与选型](docs/TECHNICAL_PLAN.md)

## 专业剪辑首选方案

| 模块 | 首选方案 | 在一次制作中怎么用 |
| --- | --- | --- |
| AI 调度 | **Claude Code / Codex** | 在外部会话读台本、分场、选工具。通过本仓 `studio.cmd` 读取工程版本，提交可撤销的剪辑。 |
| 剪辑 Skill | **ffmpeg-skill** | 调用外部 Skill 检查、裁切、拼接或转换源媒体。保留原件；普通剪点优先记在时间轴，便于人继续微调。[上游项目](https://github.com/kajisho5/ffmpeg-skill) |
| 后期 Skill | **audio-production-skill** | 结合 ffmpeg-skill 安排对白整平、淡化和多轨处理；将处理后的分轨导回工作台，与原声对照。[上游项目](https://github.com/kajisho5/audio-production-skill) |
| 声效搜索 Skill | **free-audio** | 从 Openverse 找已授权的声音，下载所选文件，连同署名清单登记到素材库。[上游项目](https://github.com/MichaelBarney/agent-skills) |
| 本地声效库 | **Sonniss + CC0 素材** | 按场景从已有音库检索。Sonniss 素材按所属包的许可登记；标为 CC0 的文件单独保留其来源与 CC0 依据。[Sonniss 素材与许可](https://sonniss.com/gameaudiogdc/) |
| 人声识别 | **WhisperX** | 用随仓 Skill 生成原始录音的带时码转写，再将词和说话人标签映射到工程剪点。工作台界面的轻量转写继续使用 faster-whisper。[项目入口](.agents/skills/whisperx/SKILL.md) |
| 音频降噪 | **DeepFilterNet** | 用随仓 Skill 调用 DeepFilterNet3 生成等长对白分轨。保留原声，复听句尾后可单独替换选中片段的音源。工作台已有的频谱降噪开关使用 FFmpeg。[项目入口](.agents/skills/deepfilternet/SKILL.md) |
| 混音 | **FFmpeg + Pedalboard** | 当前工作台已使用两者处理音频；用工程混音试听对白、环境、拟音和配乐的层次，再以同一工程版本导出。 |

五个制作工具及台本规范化校验工具的调用入口随仓库交付。FFmpeg 剪辑和后期使用本机 Python、FFmpeg 与 ffprobe；`free-audio` 使用 Node.js 访问在线素材源；`audio-script-standardizer` 仅依赖 Python 标准库。WhisperX 的独立环境和模型、DeepFilterNet 的 CPU 引擎在首次使用时获取并缓存。Sonniss 声库由制作方提供。[随仓版本与出处](docs/LICENSES.md#随仓分发的-agent-skill)

**直接在 Codex 中下达任务：**

> 先用 $audio-script-standardizer 检查台本并在不合规时非破坏性改写为制作台本；用 $ffmpeg-skill 检查原录音；用 $audio-production-skill 给片尾做 150 毫秒淡出并另存；用 $free-audio 找一条 CC0 隔窗雨声。把采用的文件连同署名导入工作台，返回可继续编辑的工程链接。

| Skill | 仓库内的入口 | 从哪里开始 |
| --- | --- | --- |
| [audio-script-standardizer](.agents/skills/audio-script-standardizer/SKILL.md) | `.agents/skills/audio-script-standardizer/scripts/check_script.py` | `py -3.12 .agents/skills/audio-script-standardizer/scripts/check_script.py "台本.md" --json`；退出码 `0` 直接进入制作，`2` 按 v1.1 规范非破坏性改写为 `<原名>_制作台本.md` 后复检。 |
| [ffmpeg-skill](.agents/skills/ffmpeg-skill/SKILL.md) | `.agents/skills/ffmpeg-skill/scripts/` | `py -3.12 .agents/skills/ffmpeg-skill/scripts/probe.py "录音.wav" --json`；精确裁切用同目录 `cut.py`。 |
| [audio-production-skill](.agents/skills/audio-production-skill/SKILL.md) | `.agents/skills/audio-production-skill/run.py` | `py -3.12 .agents/skills/audio-production-skill/run.py doctor --json` 检查相邻的 FFmpeg Skill；按说明的增益、淡出示例执行后期请求。 |
| [free-audio](.agents/skills/free-audio/SKILL.md) | `.agents/skills/free-audio/scripts/audio.mjs` | `node .agents/skills/free-audio/scripts/audio.mjs search "rain on window" --sfx --cc0 --limit 6`；试听选中结果后下载。 |
| [whisperx](.agents/skills/whisperx/SKILL.md) | `.agents/skills/whisperx/run.py` | 把中文对白转成带源时码的 JSON，供 Agent 按台本检查、映射到片段。 |
| [deepfilternet](.agents/skills/deepfilternet/SKILL.md) | `.agents/skills/deepfilternet/run.py` | 在 Windows x64 上用真实 DeepFilterNet3 处理单声道或双声道音频，写出独立的 48 kHz WAV。 |

以上从仓库根目录运行。在用 uv 初始化的 Windows 机器上，可把 `py -3.12` 换为 `.\.venv\Scripts\python.exe`。后期工具 v1.6.0 使用 16-bit PCM 中间文件；对母带有 24-bit 要求时，优先用原件和工作台的非破坏性剪点出片。

## 1. 在新 Windows 机器初始化

已实测 Windows、Node.js 24、Python 3.12 和 FFmpeg。准备 Git、Node/npm、FFmpeg（含 ffprobe），以及 `uv` 或能运行 `py -3.12` 的 Python 启动器。若缺工具，可用 Windows 软件包管理器按需安装 `Git.Git`、`OpenJS.NodeJS.LTS`、`Python.Python.3.12`、`Gyan.FFmpeg`，然后在新终端确认命令可用。

```powershell
git clone https://github.com/windssea/ai-audio-studio.git
Set-Location ai-audio-studio
& '.\Start Studio.cmd' -NoBrowser -Build
if ($LASTEXITCODE -ne 0) { throw '启动失败，请检查上一条命令输出。' }
(Invoke-RestMethod 'http://127.0.0.1:17861/api/health').app   # ai-audio-studio
.\studio.cmd skills
.\studio.cmd projects
```

如果 Agent 已经位于克隆后的仓库，从启动命令开始。首次启动会按锁文件安装 Python 和前端依赖、构建页面，并在本机数据目录生成示例。后续可直接双击 **Start Studio.cmd**。同机已有服务时，启动器可复用服务；全新 checkout 的 `-Build` 会为这一份代码准备可用的 CLI。以下命令用于工作台界面自带的轻量识别模型。WhisperX 的环境和对齐模型由其 Skill 单独管理。

```powershell
.\.venv\Scripts\python.exe scripts\fetch_models.py
```

基础剪辑、试听和导出可直接使用本地素材。在线找声音时，Openverse 提供索引；Freesound 授权搜索和原件下载需在工作台设置里配置相应凭证。[本机工作台](http://127.0.0.1:17861/)

## 2. 用一条真实录音跑通第一遍

从仓库根目录运行下面的示例。将 `$inputAudio` 改成实际文件，输出目录选仓库外的新目录。示例读取原文件、注册素材、新建独立工程并找到对白轨，按 48 kHz 时间轴放置片段，保存工程并导出试听母带和来源清单。默认导入全长；显式传入 `--seconds 8` 才会只取前八秒。

```powershell
$inputAudio = 'D:\AudioJobs\第一场\原录音.wav'  # 替换为本次素材
$delivery = Join-Path $env:TEMP ('studio-delivery-' + [guid]::NewGuid())
& '.\.venv\Scripts\python.exe' examples\first_edit.py $inputAudio --out $delivery --name '第一场 · 对白粗剪'
if ($LASTEXITCODE -ne 0) { throw '从上方错误及工程 ID 定位失败步骤。' }
ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,sample_rate,channels,duration -of json (Join-Path $delivery 'mix.wav')
```

手头还没有录音时，可以先用 FFmpeg 生成 3 秒校准音，再将其路径用作上述 `$inputAudio`：

```powershell
$inputAudio = Join-Path $env:TEMP ('studio-tone-' + [guid]::NewGuid() + '.wav')
ffmpeg -hide_banner -loglevel error -f lavfi -i 'sine=frequency=440:duration=3:sample_rate=44100' -c:a pcm_s16le $inputAudio
```

成功后，从示例返回的工程链接可以继续编辑。目录中的 `timeline.json` 是工程副本，`mix.wav` 是初始混音，`licenses.csv` 列出本次使用的素材。校准音用于验证导入和导出链路。正式节目以台本、剪辑判断与实际听审为准。[可执行示例](examples/first_edit.py)

## 3. Agent 如何完成正式剪辑

### 先用 audio-script-standardizer 校验并标准化台本

拿到任何文学台本、广播剧剧本或 ASMR 脚本时，先让 Agent 调用 `$audio-script-standardizer` 校验规范。脚本自动检查 `## 0. 制作总览`（含 Room Tone 与四轨基线）、`## [SC-01]` 分场信息块、方括号/圆括号混用与纯视觉无声词、四段式 `[SFX]`、`[PAU]` 量化停顿、`AMB`/`BGM` 进出闭合，以及文末「附录 A（分场总控表）」与「附录 B（SFX Cue Sheet）」：

```powershell
$python = '.\.venv\Scripts\python.exe'
$script = 'D:\AudioJobs\第一场\原始台本.md'  # 换为实际台本路径
& $python .agents/skills/audio-script-standardizer/scripts/check_script.py $script --json
# 退出码 0：符合规范，直接进入录音、选材或工作台多轨剪辑
# 退出码 2：列出具体缺口，保留原稿不覆盖，按 v1.1 六步法改写为 <原名>_制作台本.md 并复检至退出码 0
```

改写后的制作台本四轨标记直接映射到 AI Audio Studio 轨道（`01 VO -> dialogue`、`02 AMB -> ambience`、`03 SFX -> foley/sfx`、`04 BGM -> bgm`），并区分常规剧情音声（`-18 ~ -20 LUFS-I` / `-1.5 dBTP`）与 ASMR 双耳模式（联动 `$asmr-audio-optimizer` 的 `-23 LUFS` / `-3 dBTP` 与三大保护开关）。细则与空白模板见 [台本规范化 Skill](.agents/skills/audio-script-standardizer/SKILL.md) 与 [标准方案 v1.1](.agents/skills/audio-script-standardizer/references/standard-spec.md)。

### 用 WhisperX 对台词，用 DeepFilterNet 处理对白

可以直接对 Codex 说：“用 `$whisperx` 识别这条中文录音并给出词级时码；用 `$deepfilternet` 降噪另存，保留自然尾音和原录音。把识别结果对应到指定片段，再让我对听两版。” 两个工具都在制作机运行。WhisperX 的自动初始化使用 `uv` 和 Python 3.12；首次下载包含 PyTorch、ASR 及语言对齐模型，请预留数 GB 空间。DeepFilterNet 使用约 27 MB 的 Windows x64 CPU 引擎。两者均支持普通 CPU。

```powershell
$python = '.\.venv\Scripts\python.exe'
$voice = (Resolve-Path -LiteralPath 'D:\AudioJobs\第一场\原录音.wav').Path  # 换为实际原件
$out = New-Item -ItemType Directory -Path (Join-Path (Split-Path $voice) ('语音后期-' + [guid]::NewGuid()))
$transcript = Join-Path $out.FullName '原录音.whisperx.json'
$clean = Join-Path $out.FullName '原录音_降噪.wav'
& $python .agents/skills/whisperx/run.py $voice --language zh --output $transcript
if ($LASTEXITCODE -ne 0) { throw '转写未完成，查看 WhisperX 的错误信息' }
& $python .agents/skills/deepfilternet/run.py denoise $voice --out $clean
if ($LASTEXITCODE -ne 0) { throw '降噪未完成，查看 DeepFilterNet 的错误信息' }
```

识别使用完整原文件的时间基准。中文对齐通常细到汉字；读 JSON 时保留未能对齐的内容，并用原声复核重要词句。只需粗转写时可用 `--model tiny --no-align` 输出段落时码。说话人区分为可选项，需要相应模型访问权限。DeepFilterNet 输出 48 kHz、16-bit PCM，保留单声道或双声道。用相近听感音量对照句尾、呼吸和背景声，再决定是否采用。参数和缓存位置见 [WhisperX Skill](.agents/skills/whisperx/SKILL.md) 和 [DeepFilterNet Skill](.agents/skills/deepfilternet/SKILL.md)。

如已在时间轴上剪过这条原录音，下例会把源时码裁到所选片段并换算成成片时码，再将降噪文件登记为衍生素材。先用 `studio.cmd projects` 和 `studio.cmd read 工程ID` 取得真实 ID。换源前确认 `$voice` 对应片段的完整原文件。已有旧服务的机器可用 `studio.cmd skills` 检查 `editTypes` 是否包含 `clip.replace-source`；该操作需启动本版本后端。

```powershell
$projectId = '<工程 ID>'
$clipId = '<要处理的片段 ID>'
$d = .\studio.cmd read $projectId | ConvertFrom-Json
$clip = $d.clips | Where-Object id -eq $clipId
if (-not $clip) { throw '工程中找不到该片段' }
.\studio.cmd map-transcript $projectId $clipId $transcript --out (Join-Path $out.FullName '成片时码.json')
if ($LASTEXITCODE -ne 0) { throw '请核对转写使用的源录音和所选片段' }
$asset = .\studio.cmd import-asset $clean --derived-from $clip.asset | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw '衍生素材登记失败' }
.\studio.cmd replace-source $projectId $clipId $asset.id --revision $d.revision
if ($LASTEXITCODE -ne 0) { throw '核对素材时长和当前工程版本后再试' }
```

换源只作用于所选片段，保留片段 ID、位置、剪口、增益、淡化和效果开关，其他使用原录音的片段继续播放原声。若原片段已启用频谱降噪，复听时留意是否叠加处理过重。新素材须与完整原件在 48 kHz 工程网格上等长。一次撤销即可恢复原声。读回的 `sourceVerified` 表明是否已按原文件哈希核对转写；原生 WhisperX JSON 缺少哈希时，该值为 `false`。

### 各制作阶段的检查点

| 阶段 | Agent 的动作 | 完成依据 |
| --- | --- | --- |
| 台本规范化 | 运行 `$audio-script-standardizer` 的 `check_script.py --json` 检查来稿；若退出码为 `2`，按六步法非破坏性改写为 `<原名>_制作台本.md`（不覆盖原稿、不改原剧情）并复检至 `0`。 | 具备制作总览与 Room Tone 纪律、完整分场、四段式 `[SFX]`、量化 `[PAU]`、闭合 `AMB/BGM` 以及附录 A/B。 |
| 盘点和建项 | 核对台本版本、原录音、分轨和参考母带。用 ffprobe 检查时长、声道和采样率。已有工作台工程先 `projects`、`read` 或 `open`；新节目另建工程。 | 记录素材路径、用途、轨道与成片起点。参考母带留作 A/B，避免与等长分轨同时叠放。 |
| 对白粗剪 | 结合台本、波形和听感定位实际源入点及出点；可选用 audio-editor 转写片段辅助定位。先处理误读、重复与明显无效的停顿，再复听剪点两侧。 | 每句接得上前后语气，呼吸和尾音完整。转写存疑、台本缺句或疑似错读都附源时间码。 |
| 环境、拟音和配乐 | 按场景铺设连续的房间底声，切换场景时处理衔接。拟音对准可听见的动作，记录来源与许可。音乐先调静态增益，再按需要使用对白闪避。 | 循环试听「对白—句尾—环境—下句」；检查底声是否突然消失或抬高、拟音是否盖字。对白、音乐和环境分别独奏，再听合成。 |
| 精修与交付 | 成组提交一轮修改，再以当前 revision 导出。对导出的完整母带复测响度与真峰值，按节目要求决定是否调整。 | WAV、所需的 MP3、分轨、OTIO、时间轴备份与来源清单可读回。返还工程链接、版本、成品路径及待听审时间码。 |

例如，下面的命令读取完整混音并打印综合响度（I）和真峰值（Peak）。结合母带试听判断该调对白、环境、音乐还是最终输出增益。

```powershell
ffmpeg -hide_banner -nostats -i (Join-Path $delivery 'mix.wav') -af 'ebur128=peak=true:framelog=verbose' -f null -
```

所有时间轴字段以 **48,000 采样/秒** 表示。`start` 是成片位置；`sourceIn`、`sourceOut` 是源素材区间，右端点不包含在内。不要把 44.1 kHz 文件的原始帧数直接填进 48 kHz 工程。已混在一起的同步声音只能作为现有分轨整体编辑，若要独立调节重叠声源，需要对应原件。工具如果只做了数值检测，交付记录中应注明尚待试听的位置。[十三个 Skill 的分工和请求示例](AGENTS.md)

## 如何查找素材和调用 Skill

**在工作台里找声音**：展开「素材库」，点「找音效」，选「本地」「Openverse」或「Freesound」，输入动作或场景词（如“玻璃 轻触”或 `rain on window`）。在候选卡片上播放试听，核对作者、许可和来源页。对本地结果点「选用素材」，对在线结果选择下载。回到素材库，把选中的声音拖到目标轨道的动作发生处。

**让 Agent 来做**：可以直接说“在第 2 秒放半秒玻璃轻碰声，先找本地素材，核对授权后加到拟音轨”。工作台启动后，`.\studio.cmd skills` 的 `skills` 列出下表五个接口及其动作，`localSkills` 列出五个随仓制作工具的说明文件。前者通过 `studio.cmd skill` 操作工程，后者在制作机运行。

| Skill | 何时调用 | 动作 |
| --- | --- | --- |
| [sound-search](.agents/skills/sound-search/SKILL.md) | 找环境音、拟音或配乐，取得试听地址与授权信息 | `match` 匹配本地库，`search` 按来源搜索，`download` 将在线候选登记为本地素材 |
| [audio-director](.agents/skills/audio-director/SKILL.md) | 读取工程、素材和时长，按场景把声音排上时间轴 | `read`、`arrange` |
| [audio-editor](.agents/skills/audio-editor/SKILL.md) | 剪、移、调音，或转写一个对白片段 | `edit`、`transcribe` |
| [visual-editor](.agents/skills/visual-editor/SKILL.md) | 读取当前可视化时间轴，管理轨道和片段，与人工编辑同步 | `read`、`edit` |
| [audio-render](.agents/skills/audio-render/SKILL.md) | 按指定版本输出混音、分轨、OTIO 或素材来源清单 | `export` |

### 本地示例：找一声玻璃轻碰，放到第 2 秒

下面的 PowerShell 会新建练习工程，使用随工作台生成的 CC0 素材。正式制作时，用 `.\studio.cmd read 工程ID` 读取已有工程，按场景决定源区间和成片位置。

```powershell
$base = 'http://127.0.0.1:17861'
$doc = .\studio.cmd --url $base new '选材练习' | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw '新建工程失败' }
$projectId = $doc.id
function Invoke-StudioSkill($name, [hashtable]$request) {
    $OutputEncoding = [Text.UTF8Encoding]::new($false)  # Windows PowerShell 中文管道
    $reply = ($request | ConvertTo-Json -Depth 8 -Compress) | .\studio.cmd --url $base skill $projectId $name --revision $doc.revision --input -
    if ($LASTEXITCODE -ne 0) { throw ($reply -join ' ') }
    $reply | ConvertFrom-Json
}

$hits = Invoke-StudioSkill 'sound-search' @{action='match'; keywords=@('玻璃','轻触'); seconds=0.5}
$hits | Select-Object name,duration,creator,license,preview
$pick = $hits | Where-Object { $_.name -eq '玻璃 · 轻触.wav' -and $_.license -eq 'CC0 1.0' } | Select-Object -First 1
if (-not $pick) { throw '未找到示例素材；请检查本地素材库或更换关键词' }
([uri]::new([uri]$base, $pick.preview)).AbsoluteUri  # 可在浏览器打开试听

$foley = $doc.tracks | Where-Object role -eq 'foley' | Select-Object -First 1
$add = @{type='add'; asset=$pick.asset; track=$foley.id; start=96000; sourceIn=0; sourceOut=24000}
$doc = Invoke-StudioSkill 'audio-director' @{action='arrange'; ops=@($add)}
$doc.clips | Select-Object name,track,start,sourceIn,sourceOut
```

`match` 按文件名中的关键词命中数排序，目标秒数用于比较候选时长。示例在 48 kHz 时间轴的 96,000 采样处，放入选中源文件开头的 24,000 采样。

### 在线示例：搜窗外雨声并导入

沿用上例的 PowerShell 会话。先查看候选并打开 `preview` 试听，通过 `source`、`licenseUrl` 核对实际用途是否获准，再选定返回的 `key`。

```powershell
$rain = Invoke-StudioSkill 'sound-search' @{action='search'; provider='Openverse'; query='rain on window'}
$rain | Select-Object key,name,creator,license,licenseUrl,source,preview,variant | Format-List
```

```powershell
$chosenKey = '<填入上一步选中的实际 key>'
$asset = Invoke-StudioSkill 'sound-search' @{action='download'; key=$chosenKey; original=$false}
$asset | Select-Object id,name,samples,attribution
```

下载成功后，用 `$asset.id` 作为 `add.asset`、选择环境音轨，源出点最多取 `$asset.samples`。本地匹配可直接用 `$pick.asset`；在线搜索返回的 `key` 只用于下载。服务重启后重新搜索即可取得新 key。要查 Freesound，将 `provider` 改为 `Freesound` 并在工作台设置中配置凭证；下载其原件需 OAuth，设置 `original=$true`。交付时运行 `.\studio.cmd --url $base render $projectId licenses --revision $doc.revision --wait`，来源 CSV 按时间轴实际使用的素材生成。

### 使用首选的 free-audio 或自己的 Sonniss 音库

在同一会话按搜索结果选定真实序号，用随仓脚本下载。下面的 `1` 表示已试听选中的第一条，请按实际候选调整。下载目录请选长期保存的节目素材目录。[项目内 free-audio 操作说明](.agents/skills/free-audio/SKILL.md)

```powershell
$tool = '.agents/skills/free-audio/scripts/audio.mjs'
$media = 'D:\AudioJobs\第一场\选用素材'
node $tool search "rain on window" --sfx --cc0 --limit 6
node $tool get 1 --out $media
```

下载会写入声音文件、`CREDITS.md` 和 `.free-audio-manifest.json`。用 `.\studio.cmd import-asset "下载文件的实际路径" --free-audio` 登记文件，CLI 从同目录清单的相应条目读入作者、许可版本与链接、来源页。普通裁切或后期输出使用 `.\studio.cmd import-asset "处理分轨.wav"`；两种调用均返回素材 `id`，随后可用 `audio-director arrange` 加到目标轨道。在工程内移动、试听或导出时，保留实际引用的媒体和署名文件。

已有的 Sonniss 或 CC0 音库也可用同一接口逐文件登记。若只导入本期选中的文件，先由 Agent 在本地音库目录按动作词或场景词找候选文件，再在素材库中试听。`sound-search match` 的范围是已登记素材。具体注册与加入音轨的命令见下文「在同一工程继续编排」。Sonniss GDC 合集供媒体制作，其发布方明确禁止将这些声音用于 AI/ML 训练。[Sonniss 授权说明](https://sonniss.com/gameaudiogdc/)

## 剪辑

- 顶部素材库起始收起。点击“素材库”展开搜索、内联试听或拖入素材，展开选择保存在浏览器。无论是否展开，均可直接导入。对大型录音，选择“引用本地文件”，填写绝对路径或相对路径及对应基准目录。
- 单击片段选中，拖动中部移动（支持单段跨轨移动与吸附视觉参考线，实时提示对齐目标如播放头、其他片段起止点或网格），拖动左右边缘裁剪（裁剪短于淡化时长时自动按比例夹紧淡入淡出，不再拒绝）；双击修改源区间、时间（支持 `MM:SS.mmm` 与纯秒数）、增益、声像、淡化和效果。支持 **跨轨多选与成组移动**：`Ctrl/Cmd+单击` 可跨轨增减选区，从轨道空白处或点“框选”后拖框可跨轨批量框选，整组拖动保持相对时差同步平移，并支持整组批量删除、批量波纹删除、批量移轨与 `Ctrl/Cmd+C`/`Ctrl/Cmd+V` 跨轨复制粘贴。按 `S` 在播放头处分割（分割带淡化片段遵循原包络，切口侧不产生假淡化），按 `Delete`/`Backspace` 删除，按 `Shift+Delete`/`Shift+Backspace` 执行**波纹删除**并前移后续片段，以上均支持 `Ctrl/Cmd+Z` 一步撤销。拖动标尺设置循环范围，开启循环后轨道区显示贯穿色带并在播放栏显示起止时码。
- **桌面级右键菜单**：在**片段、轨道空白区、时间标尺、轨头、素材库卡片**上单击右键，可直接执行右键处分割、播放此处、设为循环选区、复制/粘贴/就地复制、批量移动到音轨、**波纹删除（单轨 / 全部音轨）**、**合拢此处空白（当前轨 / 全轨）**、插入单轨或全轨空白、轨头静音/独奏/增益归零/上下移轨、素材试听与入轨等操作（输入框仍保留系统原生右键菜单）。矮视口下菜单自动滚动不裁切，子菜单带斜向悬停容错，支持方向键、`Enter`、`Esc` 操作。
- “＋ 音轨”创建音轨，可重复选择同一种用途。轨头常驻 dB 数值与分段非线性音量滑杆（`-24..+12 dB` 占约 70% 行程方便微调，双击滑杆或数值无竞态归零 `0 dB`），静音或被他轨独奏排斥的轨道自动降透明度提示。按 `M` 切换当前选中片段所在轨静音，按 `Shift+S` 切换独奏。点击轨名可调整名称、增益、声像、排列位置或删除轨道，删除及其片段可一起撤销。新项目包含五种常用音轨，工程数据中的 tracks 数组决定实际数量。
- **播放控制、可控跟随与精细导航**：空格播放或暂停（鼠标点完工具栏/轨头按钮后不抢焦点，按空格始终切换播放/暂停；键盘 `Tab` 聚焦仍可用 `Enter`/`Space` 激活）；播放栏右侧支持 `1x / 1.5x / 2x` 倍速实时试听，支持经典剪辑快捷键 `J`（倒退 2 秒）/ `K`（暂停）/ `L`（播放或倍速切换）。工具栏提供**跟随播放头**开关（默认开启，快捷键 `F`），播放头将跨出视口右缘时自动翻页，播放中用户手动滚轮或拖动底部导航条查看其他区间时自动暂离不被弹回。方向键 `←` / `→` 按当前缩放档自适应步进（高放大 50–100 ms，低缩放 1 s），`Shift+←/→` 固定步进 1 秒；选中片段时按 `Alt+←/→` 可精细微调位置（Nudge，单步可撤销）。时间轴支持工具栏连续对数缩放滑轨（左缩右放，与缩小/放大按钮、`Ctrl/Cmd+滚轮` 及 `px/s` 读数双向同步，双击滑轨恢复默认缩放）、`Ctrl/Cmd+滚轮` 围绕指针缩放、`Shift+滚轮` 或横向触摸板平移，播放头离屏时缩放围绕视口中心不倒跳。用“选区”填写循环范围，“工程混音 / 片段原声”切换监听。导出窗会展示当前工程版本、总时长、可听轨数及静音/独奏警告，并提供一键取消所有静音/独奏；外部 Agent 推进版本后，弹窗支持按最新 `rN` 一键重试。
- 音频处理默认旁路。降噪采用 FFmpeg 自适应频谱降噪；标准化使用实际测得的综合响度和真峰值，目标 −16 LUFS、峰值上限 −1 dBTP；可将 BGM 片段设为随可听对白自动闪避。片段属性中的“识别人声”显示本地 Whisper 输出的成片时间与识别文字。
- 找音效支持本地库、Freesound、Openverse。外部 Agent 可按多个关键词和期望时长匹配已有声音。导入和版权清单记录作者、来源页、许可证、许可链接与实际采用的预览或原件。

### 从播放头插入空白

在时间标尺上点到上一句的句尾，点 **多轨时间轴 → 插入空白…**（或在轨道空白区 / 时间标尺右键选择「从此处插入空白…」）。确认播放头时码，选择作用范围（**全部音轨**或**仅指定音轨**；从工具栏或时间标尺右键打开默认「全部音轨」，从某条轨道空白区右键打开默认「仅指定音轨」并预选该轨，可一键切换），输入时长（默认 `2` 秒，也可填 `0.25`），再点 **插入空白**。选择「全部音轨」时所有音轨一起后移，包括静音轨、独奏轨和同用途的多条轨；选择「仅指定音轨」时仅分割并后移该轨片段，其他音轨保持原位。按空格可从插入点试听，点 **撤销** 或按 **Ctrl/Cmd+Z** 一次即可恢复整次编辑；点 **重做** 可重新插入。

例如在 **00:12.500** 留 2 秒，恰好在这里结束的上一句保持原位，原来从 **00:12.500** 开始的下一句移到 **00:14.500**，原来 **00:13.250** 的提示音移到 **00:15.250**。跨过插入点的背景音会分成两段，右段从原来的源采样和淡化位置接续。母带与分轨在这 96,000 帧内都是静音。要保留自然的房间底声，可在空白上另铺一段环境音。片尾也能插入空白，保存、重开和导出都保留这段时长。

Codex 可在仓库根目录执行同一编辑。将 `$projectId` 设为实际工程 ID，`--at` 和 `--seconds` 的单位都是秒；仅需移动单条音轨时追加 `--track <音轨ID>`。

```powershell
$doc = .\studio.cmd read $projectId | ConvertFrom-Json
$gap = .\studio.cmd insert-gap $projectId --at 12.5 --seconds 2 --revision $doc.revision | ConvertFrom-Json
# 仅在指定音轨插入空白（其余音轨保持原位）
# $gap = .\studio.cmd insert-gap $projectId --at 12.5 --seconds 2 --track dialogue --revision $doc.revision | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw $gap.message }
# 如需撤销本次插入
.\studio.cmd undo $projectId --revision $gap.revision
```

## ASMR 专属优化

AI Audio Studio 内置独立于普通口播/播客后期的 **ASMR 专属音频优化系统**，严格遵守 ASMR 核心原则：**不默认删除静音、不移除呼吸声、禁用强噪声门、默认保护原始立体声/双耳相位（绝不无条件单声道化或对真实双耳录音重复叠加 HRTF）**。所有参数与触发音标记非破坏性写入 `timeline.json`，完整支持 `Ctrl+Z` 单步撤销与「工程混音 / 片段原声」A/B 对比试听。

### 可视化优化面板与时间轴标记

- **快速打开**：点击多轨时间轴工具栏的 **「ASMR 优化」** 按钮，或在片段上右键选择 **「ASMR 优化与触发音分析…」** 打开可随时收起的独立弹窗（不挤压时间轴编辑空间）。
- **六套 ASMR 预设（建议起点，非强制标准）**：
  - **耳语型（`whisper`）**：轻度降噪 3 dB、高通 45 Hz、压缩 1.3:1、动态柔化齿音、真峰值 -3 dBTP、响度 -23 LUFS、交叉淡化 120 ms。
  - **敲击型（`tapping`）**：降噪 2 dB、高通 40 Hz、慢启动压缩 1.2:1 保护清脆瞬态、真峰值 -3 dBTP、响度 -22 LUFS、交叉淡化 40 ms。
  - **解压型（`satisfying`）**：降噪 2 dB、高通 35 Hz、温和微细节增强、压缩 1.4:1、真峰值 -2 dBTP、响度 -21 LUFS、交叉淡化 60 ms。
  - **摩擦型（`brushing`）**：极轻降噪 1 dB（禁用强门限）、高通 55 Hz 减低频震动、压缩 1.1:1、真峰值 -3 dBTP、响度 -24 LUFS、交叉淡化 200 ms。
  - **助眠型（`sleep`）**：降噪 4 dB、高通 40 Hz、压缩 1.5:1 平滑防突发高音量、真峰值 -4 dBTP、响度 -26 LUFS、交叉淡化 400 ms。
  - **双耳型（`binaural`）**：降噪 2 dB、高通 35 Hz、压缩 1.1:1、严格立体声联动保相位、真峰值 -3 dBTP、响度 -23 LUFS、交叉淡化 150 ms；可选方位角（`-90°..+90°`）与距离（`0.5..3.0 m`），已有真实双耳录音默认关闭重复空间化。
- **参数配置器**：支持降噪幅度（0–12 dB）、高通滤波（20–120 Hz）、动态压缩比（1.0–3.0:1）、真峰值目标（-8 至 -1 dBTP）、整体响度目标（-32 至 -14 LUFS）、剪辑交叉淡化（0–1000 ms）以及「保护原始双耳立体声 / 保留自然停顿与留白 / 保护有效瞬态与触发音」三大保护开关，并支持一键复制配置 JSON。
- **触发音分析、质检与无缝循环**：一键分析片段采样率、声道、LUFS、True Peak、噪声底、双耳声道相关性与质量检查建议，检出 **耳语（青蓝）/ 敲击（琥珀）/ 摩擦（翠绿）/ 异常尖峰（警示红）/ 可循环（淡紫）/ 留白** 标记并写入时间轴显示；单击时间轴上的彩色标记（特别是红色异常点）即可快速定位播放头试听。还支持按指定交叉淡化时长生成无咔哒声的等功率无缝循环 WAV 素材。

### ASMR 项目级 Skill 与 CLI 用法

| Skill | 适用场景 | 入口 |
| --- | --- | --- |
| [asmr-audio-optimizer](.agents/skills/asmr-audio-optimizer/SKILL.md) | ASMR 录音信号分析、触发音/异常分段检测、六套预设与八大模块非破坏性优化、无缝循环与质检闭环 | `.agents/skills/asmr-audio-optimizer/SKILL.md` |
| [asmr-foley-designer](.agents/skills/asmr-foley-designer/SKILL.md) | 场景类 ASMR 与 AI 视频配声（水果/玻璃切割、史莱姆、微缩美食）：材质拆解、三层多轨拟音分层、寻源署名与精修交接 | `.agents/skills/asmr-foley-designer/SKILL.md` |

```powershell
# 查看 6 套 ASMR 预设
.\studio.cmd asmr-presets

# 对片段执行信号分析并将触发音/异常标记写入时间轴
$an = .\studio.cmd asmr-analyze $projectId $clipId --apply-tags --revision $doc.revision | ConvertFrom-Json

# 应用预设（可叠加参数微调）并复核质量
$opt = .\studio.cmd asmr-apply $projectId $clipId --revision $an.revision --preset whisper --true-peak-db -3 | ConvertFrom-Json
.\studio.cmd asmr-quality $projectId $clipId --mode auto

# 生成等功率交叉淡化无缝循环素材并入轨
.\studio.cmd asmr-loop $projectId $clipId --repeats 3 --crossfade-ms 150 --add-to-timeline --revision $opt.revision
```

## 在同一工程继续编排

例如，为刚才的对白草稿加入一条已录好的环境音。工程 ID 可从上一步输出的 `projectId` 或 `.\studio.cmd projects` 获得。先引用真实文件，再用接口返回的素材 ID 和轨道 ID 编排。下例从零点铺环境音，到对白结尾或素材结尾为止。实际节目应按场景决定起止与音量。

```powershell
$projectId = '<上一步返回的 projectId>'
$room = (Resolve-Path -LiteralPath 'D:\AudioJobs\第一场\房间底声.flac').Path
$d = .\studio.cmd read $projectId | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw '读取工程失败' }
$body = [Text.Encoding]::UTF8.GetBytes((@{path=$room} | ConvertTo-Json))
$sound = Invoke-RestMethod 'http://127.0.0.1:17861/api/assets/path' -Method Post -ContentType 'application/json; charset=utf-8' -Body $body
$track = $d.tracks | Where-Object role -eq 'ambience' | Select-Object -First 1
$end = ($d.clips | ForEach-Object { $_.start + $_.sourceOut - $_.sourceIn } | Measure-Object -Maximum).Maximum
if (-not $track -or $end -le 0) { throw '请先核对目标环境轨和对白时长' }
$ops = @(@{type='add'; track=$track.id; asset=$sound.id; start=0; sourceIn=0; sourceOut=[Math]::Min([long]$sound.samples,[long]$end)})
$request = Join-Path $env:TEMP ('studio-edit-' + [guid]::NewGuid() + '.json')
[IO.File]::WriteAllText($request, (ConvertTo-Json -InputObject $ops -Depth 5), [Text.UTF8Encoding]::new($false))
$added = .\studio.cmd edit $projectId --revision $d.revision --input $request | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw "提交失败，读取当前版本并比较受影响的片段。$($added.message)" }
.\studio.cmd render $projectId wav --revision $added.revision --wait
```

导入自有或第三方素材时，可在 `/api/assets/path` 请求中附上 `attribution`，填写真实的 `creator`、`provider`、`license`、`source` 和 `licenseUrl`；最终来源清单会读取这些字段。HTTP 409 对应 CLI 退出码 3。遇到版本冲突，重读工程，与人工修改比较，再重新计算本次操作。

| 操作 | CLI 或 JSON |
| --- | --- |
| 新建和检查 | `new 名称`、`projects`、`read 工程ID`、`assets`、`skills` |
| 引用本机素材 | `import-asset 文件路径`，来自 free-audio 的文件加 `--free-audio` 从相邻清单读取署名 |
| 片段移动、分割 | `move 工程ID 片段ID --at 成片秒数 --revision 版本`，或 `split` 同参数 |
| 整组平移（支持跨轨） | edit 数组中使用 `{"type":"clips.move","ids":["片段A","片段B"],"delta":24000}`（可跨多轨同步平移） |
| 插入空白（全轨或单轨） | `insert-gap 工程ID --at 12.5 --seconds 0.25 [--track 音轨ID] --revision 版本`，等价操作为 `{"type":"insert-gap","at":600000,"duration":12000}`（单轨时加 `"track":"音轨ID"`） |
| 波纹删除（全轨或单轨） | `ripple-delete 工程ID 片段A [片段B ...] [--track 音轨ID] --revision 版本`，等价操作为 `{"type":"ripple-delete","ids":["片段A"]}`（单轨加 `"track":"音轨ID"` 或 `"scope":"track"`） |
| 合拢空白（全轨或单轨） | `close-gap 工程ID --at 12.5 [--track 音轨ID] --revision 版本`，等价操作为 `{"type":"close-gap","at":600000}`（单轨时加 `"track":"音轨ID"`） |
| 音轨管理 | `track-add 工程ID --role ambience --name 雨声 --revision 版本`；track-rename、track-move（从零计数的 --index）、track-delete 均接收音轨 ID |
| 调整混音 | `gain` 支持 --db 绝对值、--delta 相对值；track 操作的 set 接受 muted、solo、gain、pan、name |
| ASMR 专属优化 | `asmr-presets`、`asmr-analyze 工程ID 片段ID [--apply-tags --revision 版本]`、`asmr-apply 工程ID 片段ID --preset 预设 --revision 版本`、`asmr-quality 工程ID 片段ID`、`asmr-loop 工程ID 片段ID --repeats 3 --crossfade-ms 150` |
| 保存与恢复 | `save 工程ID --out 新文件.json`，`open 文件路径`；每次编辑也会原子保存 |
| 历史与输出 | `undo/redo 工程ID --revision 版本`；`render 工程ID 格式 --revision 版本 --wait`；`job 任务ID` |

本机服务提供 [OpenAPI 文档](http://127.0.0.1:17861/docs)。`GET /api/projects/{id}` 读取，`POST /api/projects/{id}/skills/{skill}` 执行工作台动作，`/ws/{id}` 推送已提交的快照。HTTP 409 在 `X-Studio-Revision` 返回当前版本，CLI 对应输出 `currentRevision`。剪辑命令以采样为时间单位，移动与分割便捷命令 --at 使用秒。[十三个项目级 Skill 的操作入口](AGENTS.md)

## 存储与导出

数据目录为 `%LOCALAPPDATA%\AI Audio Studio`，可用 `STUDIO_HOME` 切换独立数据目录。projects 内的 timeline.json 保存媒体相对引用、原始进出点、成片位置、混音设置、版本和最近 40 次撤销状态；SQLite 登记素材，cache 保存可重建的波形与处理缓存，exports 保存每次导出的文件。跨驱动器的源文件按绝对路径引用。从备份恢复会创建新工程 ID 和版本序列。恢复时先按副本目录解析引用，再尝试同机原工程目录。旧版容器轨转为普通音频用途，并保留轨 ID、源文件、片段时码和混音状态。

- WAV 为 48 kHz 双声道 24-bit PCM；MP3 为 256 kb/s。独立音轨输出按轨道顺序编号、等长的 WAV ZIP，空轨或静音轨保留对应静音文件。容器输入仅读取音流。
- OTIO 保存音频轨顺序、源媒体引用、源区间和成片间隙。同轨重叠片段分到并行 OTIO 轨。淡化、增益、声像、处理参数存于 `aiAudioStudio` 元数据，其他剪辑软件对这些参数的执行能力各异。需要复现本机混音效果时使用 WAV 或分轨。
- 浏览器从 BBC 格式的峰值缓存绘制可见片段；每个片段及其画布共用同一裁剪框。波形以各素材峰值归一化显示。Web Audio 使用当前区间的短 PCM 块，试听和导出调用相同的 48 kHz 混音逻辑。原件始终保留。

跨机继续某次制作时，另行交接有权共享的媒体和时间轴副本。例如将原件放在副本旁的 `media/` 中，把**副本**里每个 `assets[id].path` 对应到 `media/文件名`，再执行 `.\studio.cmd open <副本路径>`。核对返回的新工程 ID、轨道数及开头和结尾的试听。只克隆 Git 仓库即可建立新节目；重开某个旧节目还需取得它实际引用的素材。

## 复现验收

验证「插入空白」时，先在独立端口启动已构建的工作台，再运行 `.\.venv\Scripts\python.exe tests\verify_insert_gap.py --url http://127.0.0.1:17862`（端口换成实际值）。脚本新建七轨工程，使用本机 Chrome 打开两个编辑器，逐帧比较母带和分轨，读回 OTIO，并将截图、工程副本和结果写入 `test-results/insert-gap-工程ID/`。

| 要验证的功能 | 从已初始化的仓库根目录运行 |
| --- | --- |
| 台本规范体检、标准模板与 13 个 Skill 链接验收 | `.\.venv\Scripts\python.exe -B tests/verify_script_standardizer.py`，纯 Python 标准库离线验证不合规拦截、标准台本通过与文档链接。 |
| 裁切、后期增益和素材署名 | `.\.venv\Scripts\python.exe -B tests/verify_external_skills.py`，需 Node.js、FFmpeg、ffprobe。 |
| WhisperX 时码映射、衍生素材换源与撤销 | `.\.venv\Scripts\python.exe -B tests/verify_speech_bridge.py`，自动启动和关闭临时服务，以带已知时码的测试 JSON 核对时间轴。 |
| DeepFilterNet3 离线推理、静音和片尾 | 先用其入口执行 `setup`，再运行 `.\.venv\Scripts\python.exe -B tests/verify_deepfilternet.py`。自定义缓存可传 `--cache-dir <目录>`。 |
| ASMR 分析、预设渲染、无缝循环与界面验收 | `.\.venv\Scripts\python.exe -B tests/verify_asmr.py`，隔离 `STUDIO_HOME` 与临时端口自动验证后端 DSP、CLI 与 Playwright 浏览器交互。 |

三个脚本都使用临时工程或素材。要复测 WhisperX 的实际识别和强制对齐，按[中文对白示例](#用-whisperx-对台词用-deepfilternet-处理对白)使用整段原录音并读回输出 JSON。下面是工作台的完整回归。

```powershell
& '.\Start Studio.cmd' -NoBrowser
npm.cmd run build
npm.cmd run test:ui
.venv\Scripts\python.exe tests\verify_media.py
.venv\Scripts\python.exe tests\verify_effects.py
.venv\Scripts\python.exe tests\verify_tracks.py
```

上述完整 UI 套件需要本机 Chrome、已下载的 Whisper 权重和真实录音测试素材。运行前将 `STUDIO_QA_MEDIA` 设为测试清单路径或包含 `fixture.json` 的目录。清单可写为 `{"raw":"voice.wav","env":"room.flac","start":1.45,"sourceIn":0,"sourceOut":6.669}`；文件名相对清单解析，时码单位为秒。可提供至少 7 秒、开头有清晰中文对白的录音，以及至少 9 秒的环境音。完整测试另会访问在线素材服务。仅验证新机器能否剪辑时，运行第 2 节的示例即可。测试使用独立工程，生成物保存在本机数据目录及 Git 已忽略的 `test-results/`。

需要与当前剪辑实例隔离时，在另一个 PowerShell 会话先设置 `$env:STUDIO_HOME` 为新的数据目录，使用已初始化的 `.\.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 17862` 启动服务。相应命令写成 `.\studio.cmd --url http://127.0.0.1:17862 projects`，示例脚本使用 `--url http://127.0.0.1:17862`。完整 UI 套件默认连接 17861。[验收记录](docs/ACCEPTANCE.md) · [依赖及素材许可](docs/LICENSES.md)
