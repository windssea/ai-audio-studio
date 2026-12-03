---
name: whisperx
description: 用真实 WhisperX 在制作机识别对白、生成源媒体词级时间戳；根据需要标注说话人，并将识别 JSON 交给 Audio Studio 的时间轴映射命令。
---

# WhisperX 对白识别

在仓库根目录运行。输入完整本地原件，结果保存为新的 UTF-8 JSON。默认使用多语言 small 模型、CPU/int8 和强制对齐。中文录音建议直接指定 `--language zh`。中文对齐结果按字符提供时间锚点，需人工听审的专名、人名或疑似错字保留源时码。

```powershell
$python = '.\.venv\Scripts\python.exe'   # 工作台初始化后的 Python
$skill = '.\.agents\skills\whisperx\run.py'
$audio = 'D:\AudioJobs\第一场\原录音.wav'     # 换成本次素材
$json = 'D:\AudioJobs\第一场\识别.json'
& $python $skill $audio --output $json --language zh
if ($LASTEXITCODE -ne 0) { throw '识别未完成，请查看上方错误' }
$result = Get-Content -Raw -Encoding UTF8 -LiteralPath $json | ConvertFrom-Json
$result.segments | Select-Object start,end,text
$result.word_segments | Select-Object -First 12 word,start,end,score
```

**第一次运行**需要能执行 FFmpeg、Python 3.12 和 uv。启动脚本用 uv 为[固定的识别依赖](requirements.txt)准备独立环境，后续复用缓存。也可用 `py -3.12` 运行入口。没有 uv 时，在单独的 Python 3.12 虚拟环境里用 `python -m pip install -r .agents/skills/whisperx/requirements.txt`，再用该环境的 Python 执行入口。安装可能需要数分钟；用于语音推理的模型数据保存在制作机。

默认从 Hugging Face 获取 [small ASR 模型](https://huggingface.co/Systran/faster-whisper-small)（约 484 MB）、[中文 CTC 对齐模型](https://huggingface.co/jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn)（约 1.28 GB），并获取带 SHA-256 校验的 [NLTK 分句表](https://github.com/nltk/nltk_data)。其他语言按 WhisperX 的语言映射选择对齐模型。Silero VAD 使用随固定 [silero-vad](https://github.com/snakers4/silero-vad) wheel 提供的模型。基础转写与中文词级对齐可使用这些公开模型。

### 按录音选择参数

| 场景 | 参数和结果 |
| --- | --- |
| 快速检查 | `--model tiny` 使用约 75 MB 的多语言 ASR 权重；继续执行词级对齐。要仅做段落转写，可显式加 `--no-align`，此时 `word_segments` 为空。 |
| 已有本地权重 | `--model <CTranslate2模型目录>`、`--align-model <该语言的CTC模型目录>`。可以复用工作台已有的 `whisper-tiny` 模型目录。 |
| 自定义存储 | `--cache-dir <目录>` 指定模型缓存。默认使用 `STUDIO_HOME/models/whisperx`，Windows 默认数据目录为 `%LOCALAPPDATA%\AI Audio Studio`。需要迁移 uv 的包缓存时设置 `UV_CACHE_DIR`。离线使用前先在有网环境运行一次对应模型、语言的完整流程并保留运行环境及缓存。 |
| 多人对白 | 加 `--diarize`，在 Hugging Face 接受 [pyannote/speaker-diarization-community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) 的使用条件，并通过本机登录或 `HF_TOKEN` 提供有读取权限的账号。结果可含 `SPEAKER_00` 等聚类标签，角色姓名应与台本比对。 |
| 有兼容 GPU | `--device cuda` 适用于已验证 CUDA 可用的 PyTorch/CTranslate2 环境；入口先检查 CUDA。Windows 自动环境按 CPU 路径验收。 |

### 输出如何用于剪辑

- `timeBase=source_seconds`。段落和词的 `start/end` 是完整原件上的秒数，`startSample/endSample` 是换算后的 48 kHz 源采样位置。缺少对齐的词可能没有时间字段。上下文不足的自动识别需对照原声。
- `source.path`、`source.sha256` 和 `source.durationSeconds` 用于核对源媒体。只对某个外部截取的 WAV 做识别时，输出时间从该 WAV 的零点起算。
- 当前工程已有引用同一原件的片段时，可执行 `.\studio.cmd map-transcript <工程ID> <片段ID> <识别.json> --out <新映射文件.json>`，将保留源区间内的识别锚点转换成成片时码，再决定剪点。一次识别可复用于多个引用同一原件的片段。
- 输入原件保持只读，已有的输出文件会触发错误。声纹分组需要授权和单独模型；遇到不可访问的 Hugging Face 权重时可改用已有的本地目录。若静音录音没有检测到语音，检查 `segments` 与 `aligned` 字段。

项目入口调用 [WhisperX v3.8.6](https://github.com/m-bain/whisperX/tree/v3.8.6)（BSD-2-Clause）。small/tiny ASR 模型卡标注 MIT，中文对齐模型卡标注 Apache-2.0。各模型的来源与使用条件见上游模型卡。音频由 WhisperX 调用本机 FFmpeg 解码，作为内存波形交给识别和对齐模块。部分 Windows 静态 FFmpeg 安装会让 pyannote 在导入时提示 torchcodec 动态库不可用；此入口的文件解码走 FFmpeg 可执行文件。
