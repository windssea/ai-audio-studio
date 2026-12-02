---
name: audio-production-skill
description: 根据已决定的剪点和参数执行音频后期。适用于对对白做增益、淡化、压缩、降噪、响度标准化，将多个音源混合、闪避、导出分轨，并核验音频文件与处理记录。
---

# 音频后期处理

使用本目录的 `run.py` 执行上游 audio-production 的类型化操作图。默认执行引擎是仓库内相邻的 `ffmpeg-skill`。从仓库根目录运行；Windows 可用工作台的 Python 环境：

```powershell
$python = '.\.venv\Scripts\python.exe'
$tool = '.\.agents\skills\audio-production-skill\run.py'
& $python $tool doctor --json
& $python $tool skill --json
```

`doctor` 检查 FFmpeg、ffprobe 和实际加载的 FFmpeg Skill。`skill` 返回此版本实时生成的契约，可查询各操作所需字段。这些工具使用本机 Python 标准库；已有 Python 3.12 的机器也可用 `py -3.12` 调用同一入口。

## 处理一条对白

先试听原声或测量峰值与响度，再决定处理参数。例如，将项目工作目录中的 `voice.wav` 降低 6 dB、尾部淡出 0.15 秒，另存为 `voice-treated.wav`。将以下请求存为该目录内的 UTF-8 文件 `post.json`：

```json
{
  "schema": "audio-production/request@1",
  "project": {
    "project_id": "dialogue-post",
    "sources": [{"source_id": "mic", "path": "voice.wav"}],
    "tracks": [{"track_id": "voice", "source_id": "mic"}],
    "operations": [
      {"op_id": "gain", "type": "GAIN", "inputs": ["track:voice"], "parameters": {"gain_db": -6}},
      {"op_id": "tail", "type": "FADE_OUT", "inputs": ["op:gain"], "parameters": {"duration": 0.15}}
    ],
    "outputs": [{"output_id": "treated", "operation": "op:tail", "path": "voice-treated.wav", "format": "wav"}]
  }
}
```

```powershell
$work = (Resolve-Path -LiteralPath 'D:\AudioJobs\第一场').Path  # 换成实际项目目录
$request = Join-Path $work 'post.json'
& $python $tool validate $request --json
if ($LASTEXITCODE -ne 0) { throw '后期请求无效' }
& $python $tool run $request --workspace $work --json
if ($LASTEXITCODE -ne 0) { throw '后期处理失败，检查 JSON 的 error 字段' }
```

请求中的相对音频路径以 `--workspace` 为基准，操作图的范围与淡化时长使用秒。需要查看预计的处理顺序时可用 `plan` 代替 `run`。按 `ok`、`results` 和 `outputs` 核对完成情况，读回处理文件并对照时长、增益和句尾。对工作台工程，将新音频通过 `POST /api/assets/path` 登记，再使用 `audio-editor` 或 `visual-editor` 将真实素材 ID 放到对应位置。保留原声，避免同时播放两份对白。需要严格的 24-bit 母带链时，请注意此上游版本使用 16-bit PCM 中间文件。

## 来源

上游为 kajisho5/audio-production-skill v1.6.0，提交 `41663792a5fc584b489541cbf6d1042475a6f695`。本目录保留上游 `src/audio_production/` 和 MIT 原文；`run.py` 与本说明适配项目级 Codex 发现和执行。上游 JSON 中的 Skill ID 为 `audio-production`。[上游使用说明和能力边界](https://github.com/kajisho5/audio-production-skill/blob/41663792a5fc584b489541cbf6d1042475a6f695/README.md) · [许可证](LICENSE)
