---
name: deepfilternet
description: 用真实 DeepFilterNet3 在 Windows x64 CPU 上降低对白的背景噪声。从本地录音生成等长、延迟已补偿的增强 WAV，适用于创建独立人声分轨、与原声比较、在工作台按原时间轴换源。
---

# 用 DeepFilterNet 降低对白噪声

从仓库根目录运行 `.agents/skills/deepfilternet/run.py`。需要 Windows x64、Python 3.12、FFmpeg 和 ffprobe。首次使用自动下载固定的官方 v0.5.6 引擎（26,912,256 字节，内置 DeepFilterNet3 ONNX 模型）并校验 SHA-256；之后可以离线运行。

```powershell
$python = '.\.venv\Scripts\python.exe'
$tool = '.agents\skills\deepfilternet\run.py'
$source = 'D:\AudioJobs\第一场\对白原音.flac'   # 本次实际素材
$enhanced = 'D:\AudioJobs\第一场\对白降噪.wav'  # 新文件
& $python $tool denoise $source --out $enhanced --atten-lim-db 12
if ($LASTEXITCODE -ne 0) { throw 'DeepFilterNet 处理失败，请查看上方错误。' }
```

可用 `py -3.12` 直接调用同一脚本。执行 `run.py setup` 可提前下载或校验引擎；`setup` 和 `denoise` 均支持 `--cache-dir <目录>` 以及 `--offline`。默认缓存位于工作台数据目录的 `models/deepfilternet/0.5.6/`，遵循 `STUDIO_HOME`。离线机器还可将相同版本的官方文件以原发布文件名放进选定的缓存目录，再运行 `setup --offline` 校验。输出路径已存在时会拒绝覆盖。成功时标准输出返回 JSON，其中的 `file`、`sampleRate`、`channels`、`bitDepth` 和 `frames` 描述实际成品。

## 处理与验收

1. 对白含风扇声、底噪或其他干扰时，先取同时含台词、呼吸和间隙的代表段比对。默认最大衰减为 12 dB，数值越大允许越强处理；上限 100 dB。若齿音、呼吸尾部或房间声听起来生硬，降低数值重做。
2. FFmpeg 从第一条音流解码至 48 kHz，保留单声道或左右双声道。真正的增强由 DeepFilterNet3 完成，官方引擎输出 PCM16。长录音按 120 秒处理，块间使用 5 秒历史预热和 100 ms 重叠融合。封装补足模型前瞻及末尾短帧，按实际算法路径补偿延迟，保留源音的首尾。中间若有完整的数字静音帧，先使模型延迟状态通过该处，再恢复原有零样本，避免吞掉静音前的尾音。若实际解码帧数与工作台的容器时长换算仅差一个采样点，在片尾补或裁该帧；差距更大时保留实际解码长度并报告。JSON 的 `decodedFrames`、`sourceGridFrames`、`frames`、`gridAdjustmentFrames` 分别给出实际解码长度、工程参考网格、输出长度和末尾调整量。输出为 RIFF/WAV，超大节目请按卷处理。过程中需要临时磁盘空间（48 kHz 双声道浮点解码约 23 MB/分钟，另计输出及工作块）。
3. 原声和增强版在接近相同响度下比较首句、句尾、静段及左右声像，核对首尾瞬态和时长。该处理会改变波形；片尾淡出、去停顿与响度标准化由后续剪辑决定。
4. 若增强版来自已登记素材的**整段原文件**且源时间轴相同，用下列命令登记后为指定片段换源。素材和片段 ID 取自实际工程，命令失败时先检查失败原因。截取片段、重新编排、容器时长含填充或不同音流等情况应按真实源范围另行编排。

```powershell
$doc = .\studio.cmd read $projectId | ConvertFrom-Json
$clip = $doc.clips | Where-Object id -eq $clipId | Select-Object -First 1
if (-not $clip) { throw '请核对目标片段 ID。' }
$asset = .\studio.cmd import-asset $enhanced --derived-from $clip.asset | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw '增强分轨登记失败。' }
.\studio.cmd replace-source $projectId $clip.id $asset.id --revision $doc.revision
```

## 引擎和模型来源

官方 Windows x64 v0.5.6 release 的 SHA-256 为 `75e11fa16445f560cb6b021521ddb89e89270d13b83089705d98776f58fd7915`（本项目从官方发布文件计算并锁定）。发布版把标准 DeepFilterNet3 模型嵌入 CPU 引擎。上游 v0.5.6 包含 MIT 与 Apache-2.0 许可，当前上游许可说明将代码和模型权重均列为两者任选。仓库分发 Python 调用脚本，官方程序和权重缓存在制作机。[固定版本](https://github.com/Rikorose/DeepFilterNet/releases/tag/v0.5.6) · [固定版本许可](https://github.com/Rikorose/DeepFilterNet/blob/978576aa8400552a4ce9730838c635aa30db5e61/LICENSE) · [上游许可说明](https://github.com/Rikorose/DeepFilterNet#license)
