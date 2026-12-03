---
name: visual-editor
description: 以稳定 ID 读取或编辑 AI Audio Studio 的可视化时间轴，与正在打开的浏览器同步。
---

# visual-editor

通过 projects 获取项目 ID。read 返回 tracks、clips、assets、revision 等。edit 支持 track.add、track.move、track.delete、add、clip、clip.replace-source、clips.move、track、split、delete、rename、undo、redo。轨道 ID 与用途 role 分离，同类可重复；整组移动使用 ids 和 delta 整数采样。处理版与原素材全长相同时，可用 clip.replace-source 的 id（目标片段）和 asset（新素材）替换该片段的音源，一次撤销恢复。

支持动作：read, edit。先从仓库根目录运行 `.\studio.cmd projects`，再运行 `.\studio.cmd read $projectId`。保留读到的 revision。把下面的 JSON 保存为 UTF-8 的 request.json。

```json
{"action":"read"}
```

```powershell
.\studio.cmd skill $projectId visual-editor --revision $revision --input request.json
```

clip 编辑示例为 type=clip、id=实际片段 ID、set={start:96000}。split 的 at 为成片绝对采样位置。人工与外部提交共用版本序列。更新会通过 /ws/{project} 广播。

从播放头给所有音轨留出停顿时，用一次 `insert-gap` 编辑。下面在 12.5 秒处插入 2 秒，包含静音、独奏轨以及同轨重叠片段。截止插入点的内容保留，跨点片段接续原源区间和淡化包络；从该点起的片段整体后移。片尾插入也会保存在工程时长中。

```json
{"action":"edit","ops":[{"type":"insert-gap","at":600000,"duration":96000}]}
```

便捷命令 `.\studio.cmd insert-gap $projectId --at 12.5 --seconds 2 --revision $revision` 以秒输入，返回整数采样操作及新版本。一次 `undo` 可以恢复全部音轨。

适配入口为 `POST /api/projects/{projectId}/skills/visual-editor`。提交的时钟为 48,000 样本/秒，增益单位 dB，声像范围 −1 到 +1。遇到 HTTP 409 时，CLI 退出码为 3，输出含 currentRevision。重新读取工程并核对人工修改后，再决定是否重新提交。
