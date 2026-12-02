---
name: audio-director
description: 根据用户剧情和工程上下文规划音频，读取本地素材，按时间点通过结构化操作实施编排。
---

# audio-director

外部 Agent 在自己的会话分析剧本，给出对白、环境、拟音、特效、配乐的入点、时长、层次和素材依据。先读取工程上下文与可用素材，把片段绑定到已存在的素材 ID。

支持 read 和 arrange。先从仓库根目录运行 `.\studio.cmd projects`，再运行 `.\studio.cmd read $projectId`。保留读到的 revision。把下面的 JSON 保存为 UTF-8 的 request.json。

```json
{"action":"read"}
```

```powershell
.\studio.cmd skill $projectId audio-director --revision $revision --input request.json
```

读取当前项目、素材库与成片时长。然后用 arrange 提交一次原子操作数组。例如一个 add 包含 asset、track、start、sourceIn、sourceOut，后三项使用样本。可先用 sound-search 匹配和下载缺少的声音。

适配入口为 `POST /api/projects/{projectId}/skills/audio-director`。提交的时钟为 48,000 样本/秒，增益单位 dB，声像范围 −1 到 +1。遇到 HTTP 409 时，CLI 退出码为 3，输出含 currentRevision。重新读取工程并核对人工修改后，再决定是否重新提交。
