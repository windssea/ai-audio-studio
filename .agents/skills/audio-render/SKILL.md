---
name: audio-render
description: 按指定工程版本渲染 WAV、MP3、独立音轨、OTIO 或版权清单，并查询真实输出路径。
---

# audio-render

读取当前 revision，提交 action=export、format=wav/mp3/stems/otio/licenses。通过返回的 job 查询状态或使用 CLI 的 render --wait。

支持动作：export。先从仓库根目录运行 `.\studio.cmd projects`，再运行 `.\studio.cmd read $projectId`。保留读到的 revision。把下面的 JSON 保存为 UTF-8 的 request.json。

```json
{"action":"export","format":"wav"}
```

```powershell
.\studio.cmd skill $projectId audio-render --revision $revision --input request.json
```

GET /api/jobs/{job} 返回 state 和最终本地 file。state=done 时从 /api/jobs/{job}/file 下载。渲染任务固定使用提交时的工程快照。

适配入口为 `POST /api/projects/{projectId}/skills/audio-render`。提交的时钟为 48,000 样本/秒，增益单位 dB，声像范围 −1 到 +1。遇到 HTTP 409 时，CLI 退出码为 3，输出含 currentRevision。重新读取工程并核对人工修改后，再决定是否重新提交。
