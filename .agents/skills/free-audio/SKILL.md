---
name: free-audio
description: "用 Openverse 搜索和下载现有授权的拟音、环境音、配乐，筛选 CC0，生成署名清单，并可将文件登记到 AI Audio Studio。当需要 sound effect、BGM、素材下载或 audio credits 时使用。"
---

# free-audio

在 AI Audio Studio 仓库根目录运行。Node.js 24 可直接运行随仓库提供的脚本。搜索及下载需要访问 Openverse 和素材提供方；运行 `credits` 可以使用本地清单。查找本机已经登记的声音时，可以使用 [sound-search](../sound-search/SKILL.md)。

## 搜索与试听

先确定场景、动作、时长、空间和许可需求。下面的例子以 CC0 隔窗小雨为目标。每个并行制作任务选用自己的缓存目录；同一批搜索和下载使用同一缓存。

```powershell
$freeAudio = (Resolve-Path '.agents/skills/free-audio/scripts/audio.mjs').Path
$env:FREE_AUDIO_CACHE_DIR = Join-Path $env:TEMP ('free-audio-search-' + [guid]::NewGuid())
$mediaDir = Join-Path $env:TEMP ('free-audio-assets-' + [guid]::NewGuid())  # 制作时改为节目的素材目录
$json = node $freeAudio search 'rain on window' --sfx --cc0 --limit 6 --json
if ($LASTEXITCODE -ne 0) { throw 'Openverse 检索失败' }
$hits = @(ConvertFrom-Json -InputObject ($json -join [Environment]::NewLine))
$hits | Select-Object title,creator,license,license_url,url,foreign_landing_url
```

`--sfx` 搜 Freesound，`--music` 搜 Jamendo 和 Wikimedia，`--speech` 搜 Wikimedia。可用 `--length shortest|short|medium|long` 缩小范围，`--commercial` 或 `--license by,by-sa` 请求合适的许可。通过候选的 `url` 试听并核对 `foreign_landing_url`、`license` 和 `license_url`。Freesound 返回的 CDN 预览与原始录音可能有不同编码。记录实际采用的文件版本。

## 下载并保存来源

以下示例选第一个候选。正式使用时将 `$number` 改为已试听并选定的候选序号（从 1 开始）；也可给 `get` 一个 Openverse UUID。

```powershell
$number = 1
if ($number -lt 1 -or $number -gt $hits.Count) { throw '未找到选定的候选，请调整关键词' }
$chosen = $hits[$number - 1]
node $freeAudio get $number --out $mediaDir
if ($LASTEXITCODE -ne 0) { throw '下载未完整完成，请检查输出或源站可用性' }
$manifest = Get-Content -LiteralPath (Join-Path $mediaDir '.free-audio-manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$entry = $manifest | Where-Object id -eq $chosen.id | Select-Object -First 1
if (-not $entry) { throw '下载清单中没有所选素材' }
$file = (Resolve-Path -LiteralPath (Join-Path $mediaDir $entry.file)).Path
ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,sample_rate,channels -of json $file
```

`get` 产生音频、`.free-audio-manifest.json` 和 `CREDITS.md`。根据每条素材的许可保留署名及来源。如果要从现有清单重建署名文件，可运行 `node $freeAudio credits --out $mediaDir`。若搜索返回空列表，换用更具体的英文动作词或调整时长；若源站限流，保留已有候选和下载记录，按源站提示稍后再试。

每次完整写入后才会发布音频和清单。清单损坏时从备份恢复后再执行；原清单会保留。相同素材重复下载会复用已有文件，文件丢失或为零字节时会重新取回。`get` 和 `credits` 同时写入同一目录会返回占用提示；等待先前任务结束后重试。若任务曾被强制终止，读取该目录的 `.free-audio-write.lock`，在记录的主机上核实对应 PID 的写入任务已经结束，再移除该锁及该次任务遗留的 `.free-audio-*.part` 临时文件并重试。

## 交给工程

确认工作台已启动后，在同一 PowerShell 会话用 CLI 读取音频旁的清单并将素材登记到库。正式制作应将音频与清单保存在持久的节目目录。新版清单同时记录实际下载地址（`mediaUrl`）和所采用的版本（`variant`）。

```powershell
$asset = .\studio.cmd import-asset $file --free-audio | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw '请检查素材和相邻清单中的文件名、来源与许可' }
$asset | Select-Object id,name,samples,attribution
```

用 `$asset.id` 在 [audio-director](../audio-director/SKILL.md) 的 `arrange` 或 [audio-editor](../audio-editor/SKILL.md) 的 `edit` 中放置片段。目标轨道和 revision 从当前工程读取。[编排与导出示例](../../../README.md#在同一工程继续编排)

## 上游来源

脚本来自 [MichaelBarney/agent-skills 的固定版本](https://github.com/MichaelBarney/agent-skills/tree/fbd97fe304c5d5fb785cc5fdfe1446ab1f1afe29/skills/free-audio)，随附 [MIT 许可](LICENSE)。本仓库提供中文操作说明、独立缓存目录、下载版本记录、原子写入与目录写锁、丢失文件恢复，以及下载失败时的非零退出码。
