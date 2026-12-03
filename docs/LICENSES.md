# 依赖、模型与素材许可

核对日期为 2026-12-02。机器可读清单记录从本次安装中读到的每个直接依赖版本、许可证、仓库、上游 peer 范围和 FFmpeg configure 参数。前端完整依赖树由 package-lock.json 锁定，Python 的直接与传递依赖由 requirements.txt 锁定。可重新执行 `.venv\Scripts\python.exe scripts\dependency_audit.py` 生成清单。[直接依赖清单](dependencies.json)

## 随仓分发的 Agent Skill

| 项目目录 | 固定上游 | 包含的代码与本仓适配 |
| --- | --- | --- |
| [ffmpeg-skill](../.agents/skills/ffmpeg-skill/SKILL.md) | [v4.39.0 · e710a9a](https://github.com/kajisho5/ffmpeg-skill/tree/e710a9a822c13cba25374fc2529f2322eeab501b) | 随仓保存官方发行包的 Skill 安装内容，包括 Python 工具、契约、模板和参考文档。npm 包 SHA-512 为 `ff6h+RJKjElhVDrz8NmAfynnMn3RaVOiWQQoIcKBffKzlfb3hMvKfoxiWpigSVIuTtfhfHufz6QtW9enC27SXA==`。[MIT 许可](../.agents/skills/ffmpeg-skill/LICENSE) |
| [audio-production-skill](../.agents/skills/audio-production-skill/SKILL.md) | [v1.6.0 · 4166379](https://github.com/kajisho5/audio-production-skill/tree/41663792a5fc584b489541cbf6d1042475a6f695) | 上游 Python 执行模块，另附本项目的中文 Skill 和 `run.py` 入口，默认选择同仓 FFmpeg 工具。[MIT 许可](../.agents/skills/audio-production-skill/LICENSE) |
| [free-audio](../.agents/skills/free-audio/SKILL.md) | [fbd97fe · MichaelBarney/agent-skills](https://github.com/MichaelBarney/agent-skills/tree/fbd97fe304c5d5fb785cc5fdfe1446ab1f1afe29/skills/free-audio) | 上游 Node.js 工具，本仓附中文流程、缓存目录选项、下载失败反馈及用于工作台登记的媒体来源记录。下载到的录音按各自清单登记许可。[MIT 许可](../.agents/skills/free-audio/LICENSE) |

升级其中一个工具时核对其许可、版本和实际运行文件，重新验证后期执行器与 FFmpeg Skill 的契约版本，以及 `free-audio` 清单到工作台来源字段的对应关系。

## 编辑器与浏览器依赖

选择 npm 的 `latest` 稳定线和上游 `main` 文档。browser **16.0.1** 依赖 core **12.6.2**、engine **13.6.1**，要求 React / React DOM ^18.2.0 或 ^19.0.0、styled-components ^6、dnd-kit ^0.5。可选的 Tone peer 为 ^15.0.0，playout peer 为 ^12.5.5。锁定 playout **12.5.5**、Tone **15.1.22**、media-element-playout **12.3.3**。playout 的 engine peer 为 >=7。未启用的 WAM、录音、批注属于上游可选 peer。npm ls 已检查已安装的 peer 树。[稳定分支](https://github.com/naomiaro/waveform-playlist/tree/main) · [稳定版波形文档](https://naomiaro.com/waveform-playlist/examples/waveform-data/)

主时间轴使用稳定版 @waveform-playlist/browser 的 loadWaveformData 读取 BBC peaks，并使用 ui-components 14.0.1 的原生 Channel 在每个可见片段的裁剪框内绘图。core 提供峰值数组类型。Web Audio 用同一时钟调度服务端按实际时间轴混合的短音频块。Tone 和 Waveform Playlist 均为 MIT，waveform-data.js 为 **LGPL-3.0**，保留其上游来源与许可证。Lucide React 包元数据为 ISC，其中源自 Feather 的图标同时附 MIT 声明。[waveform-data.js](https://github.com/bbc/waveform-data.js) · [Lucide 许可](https://lucide.dev/license) · [Tone.js](https://github.com/Tonejs/Tone.js)

## 后端与外部程序

| 组件 | 锁定版本 | 许可证 |
| --- | --- | --- |
| FastAPI | 0.165.0 | MIT |
| Uvicorn | 0.55.0 | BSD-3-Clause |
| HTTPX | 0.29.0 | BSD-3-Clause |
| python-multipart | 0.0.34 | Apache-2.0 |
| NumPy | 2.5.5 | 以 wheel 的组合表达式及其随附第三方声明为准 |
| Pedalboard | 0.9.26 | GPL-3.0 |
| OpenTimelineIO | 0.18.1 | Apache-2.0 |
| faster-whisper | 1.2.1 | MIT |
| python-dotenv | 1.2.4 | BSD-3-Clause |

本机 FFmpeg / ffprobe 为 Gyan 9.0.1 full build，`ffmpeg -version` 包含 `--enable-gpl --enable-version3 --enable-libx264`，`ffmpeg -L` 报告 GPL v3 或更高。这个结论对应本机构建。工作台通过 PATH 调用工具。Pedalboard 作为 Python 依赖安装，用于实际增益处理。OpenTimelineIO 用于序列化和读回工程，SQLite 来自 CPython 标准库。发布其他机器安装包时，应连同所分发的 GPL/LGPL 组件和构建方式核对其各自的再分发条件。[FFmpeg](https://ffmpeg.org/legal.html) · [Pedalboard](https://github.com/spotify/pedalboard/blob/master/LICENSE) · [OpenTimelineIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO) · [SQLite](https://sqlite.org/copyright.html)

## 本机语音模型

| 随项目提供的入口 | 首次运行取得的资源 | 来源与许可 |
| --- | --- | --- |
| [WhisperX](../.agents/skills/whisperx/SKILL.md) | WhisperX 3.8.6、独立 Python 依赖、多语 ASR 权重及目标语言的对齐权重 | WhisperX 为 BSD-2-Clause。默认 small 的 CTranslate2 权重来自 Systran（MIT），默认中文 CTC 对齐模型来自 jonatasgrosman（Apache-2.0）。可选说话人区分使用 gated 模型，按模型页面的访问条件单独配置。[WhisperX 发行包](https://pypi.org/project/whisperx/3.8.6/) · [ASR 模型](https://huggingface.co/Systran/faster-whisper-small) · [中文对齐模型](https://huggingface.co/jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn) · [说话人区分模型](https://huggingface.co/pyannote/speaker-diarization-community-1) |
| [DeepFilterNet](../.agents/skills/deepfilternet/SKILL.md) | Windows x64 的官方 v0.5.6 引擎，内含 DeepFilterNet3 模型，26,912,256 字节；SHA-256 为 `75e11fa16445f560cb6b021521ddb89e89270d13b83089705d98776f58fd7915` | 项目当前声明源码与仓内权重可选 MIT 或 Apache-2.0。启动器从官方发布页按需获取并验证文件。[固定版本发布页](https://github.com/Rikorose/DeepFilterNet/releases/tag/v0.5.6) · [许可说明](https://github.com/Rikorose/DeepFilterNet#license) |

选中片段的人声识别使用 Systran/faster-whisper-tiny（MIT）。CTranslate2 在 CPU 上以 int8 运行，faster-whisper 同捆的 Silero VAD v6 用于检测语音，Silero VAD 上游为 MIT。单独的下载清单锁定 Whisper 权重、配置和分词文件的上游提交、SHA-256 与下载地址。它们保存在本机数据目录的 models/whisper-tiny 中。[语音模型锁文件](../scripts/models.json) · [Whisper 模型卡](https://huggingface.co/Systran/faster-whisper-tiny) · [Silero VAD](https://github.com/snakers4/silero-vad)

## 素材

- `backend/demo.py` 生成的五种合成音是本项目原创声音素材，供用户按 CC0 1.0 使用。可从公式重新生成。[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)
- 本地文件可在导入时填作者、来源页、许可证和许可链接。未填写时标为“用户提供，权利待确认”。验收录音及既有混合分轨仅作本机只读引用。分轨内部的第三方构成应随原工程“素材来源.csv”另行核对。
- Freesound 的搜索与预览需要 API Token 或 OAuth，原文件下载使用用户提供的 OAuth2 Bearer。素材本身遵循每条结果的许可证，API 使用还受服务条款约束。[Freesound API](https://freesound.org/docs/api/resources_apiv2.html) · [API 使用条件](https://freesound.org/help/developers/)
- Openverse 提供索引与源站链接。当索引指向 Freesound CDN 预览时，工作台明确记为“预览”。验收时搜索 rain，取得 InspectorJ 的 *Rain, Moderate, C.wav* 的 MP3 预览，来源页标注 CC BY 4.0。下载文件只在本机素材目录。[来源页](https://freesound.org/people/InspectorJ/sounds/401275/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [Openverse API](https://docs.openverse.org/api/)
- 导出版权 CSV 按成片实际使用的素材去重，列出作者、提供方、来源页、许可证、采用版本和文件引用。对用户拥有或另行得到授权的文件，应以其原始授权记录为准。
