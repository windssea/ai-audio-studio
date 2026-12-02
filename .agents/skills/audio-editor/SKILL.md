---
name: audio-editor
description: 通过本机 Audio Studio 直接移动、分割、裁剪片段，控制混音和音频处理，支持 Whisper 时间戳识别。
---

# audio-editor

使用 visual-editor 读取 revision 和片段 ID。用 edit 提交一组操作，用 transcribe 加 selected 片段 ID 返回按成片时间标注的文字。

支持动作：edit, transcribe。先从仓库根目录运行 `.\studio.cmd projects`，再运行 `.\studio.cmd read $projectId`。保留读到的 revision。把下面的 JSON 保存为 UTF-8 的 request.json。

```json
{"action":"edit","ops":[{"type":"track","id":"ambience","set":{"gain":-6}}]}
```

```powershell
.\studio.cmd skill $projectId audio-editor --revision $revision --input request.json
```

片段支持 start、sourceIn、sourceOut、fadeIn、fadeOut、gain、pan、denoise、normalize、duck，duck 适用于 bgm。track 可设 muted、solo、gain、pan。撤销和重做各自单独提交。

适配入口为 `POST /api/projects/{projectId}/skills/audio-editor`。提交的时钟为 48,000 样本/秒，增益单位 dB，声像范围 −1 到 +1。遇到 HTTP 409 时，CLI 退出码为 3，输出含 currentRevision。重新读取工程并核对人工修改后，再决定是否重新提交。
