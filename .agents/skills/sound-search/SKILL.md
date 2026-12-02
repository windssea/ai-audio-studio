---
name: sound-search
description: 从本地音库、Openverse、Freesound 搜索与试听声音，匹配可用素材并导入带来源和许可证的文件。
---

# sound-search

外部 Agent 根据剧情提取实际可听见的动作与声音关键词。调用 match 用关键词和目标时长对本地真实候选排序。search 可用 provider=本地、Openverse 或 Freesound。

支持动作：search, match, download。先从仓库根目录运行 `.\studio.cmd projects`，再运行 `.\studio.cmd read $projectId`。保留读到的 revision。把下面的 JSON 保存为 UTF-8 的 request.json。

```json
{"action":"match","keywords":["玻璃","轻触"],"seconds":2}
```

```powershell
.\studio.cmd skill $projectId sound-search --revision $revision --input request.json
```

检索结果含 preview、source、creator、license、licenseUrl 和 variant。本地用 asset ID；外部用 download 和 key 导入。Freesound 原件需要用户已设置 OAuth2，普通预览设置 original=false。选择符合用户用途的素材并保留来源。

适配入口为 `POST /api/projects/{projectId}/skills/sound-search`。提交的时钟为 48,000 样本/秒，增益单位 dB，声像范围 −1 到 +1。遇到 HTTP 409 时，CLI 退出码为 3，输出含 currentRevision。重新读取工程并核对人工修改后，再决定是否重新提交。
