---
name: asmr-foley-designer
description: 面向场景类 ASMR 与 AI 生成视频配声（水果切割、玻璃切割、史莱姆、微缩美食等）的材质拆解、多轨拟音分层、素材寻源署名与 AI Audio Studio 时间轴对齐工作流。
---

# asmr-foley-designer

本 Skill 用于为无声 AI 视频或实拍 ASMR 画面设计高质感、层次分明的拟音与声景编排，最终交由 [asmr-audio-optimizer](../asmr-audio-optimizer/SKILL.md) 完成精修与质检交付。

## 一、场景拆解方法（材质 → 动作 → 接触点）

在动手选素材前，按时间码把画面拆成三张表：

1. **材质（Material）**：果肉/脆皮、玻璃/陶瓷、黏液/史莱姆、木头/金属、油锅/蒸汽、织物/纸张。
2. **动作（Action）**：切入、撕裂、轻敲、揉捏、刮擦、倾倒、落桌、呼吸/停顿。
3. **接触点（Contact Point）**：瞬态起始帧（刀锋触皮、指尖落杯）、持续摩擦段、余韵与自然留白段。

## 二、标准三层多轨分层架构

在 AI Audio Studio 中使用 `track.add` 建立清晰的分层（保留原有音轨，不删除已有轨道）：

| 层级 | 建议音轨角色 / 命名 | 声音内容 | 典型混音与空间策略 |
| --- | --- | --- | --- |
| **1. 主体声（Primary）** | `foley` · `主体拟音` | 切割主声、敲击主瞬态、揉捏主动作 | 居中或贴近画面主体方位；保留清晰起音，切忌过度压缩 |
| **2. 细节声（Micro-Detail）** | `sfx` / `foley` · `纹理微细节` | 汁水溅滴、玻璃微裂纹、泡沫气泡、手指摩擦细响 | 音量比主体低 3–8 dB，可适度左右错位营造微立体感 |
| **3. 环境声（Ambient Bed）** | `ambience` · `近场空间底声` | 柔和房间空气感、微弱厨房炉火/窗外微风 | 连续铺底、极低电平（-38 至 -30 LUFS），避免剪辑点突然断底噪 |

## 三、常见场景配声配方

- **水果切割（如冰晶水果 / 脆瓜）**：
  - 主体声：脆裂切入瞬态 + 刀背落砧板闷响；
  - 细节声：汁水微渗 + 冰晶/果肉纤维细碎声；
  - 推荐精修预设：`satisfying`（保留脆感微细节，高通 35 Hz 保砧板低频厚度）。
- **玻璃切割 / 晶石敲击**：
  - 主体声：高频划痕 + 清脆敲击起音；
  - 细节声：玻璃微颤余韵；
  - 推荐精修预设：`tapping`（慢启动保护清脆瞬态，严格真峰值 -3 dBTP 防高频刺耳）。
- **史莱姆 / 黏液揉捏**：
  - 主体声：湿润挤压与慢速拉伸；
  - 细节声：细密气泡爆裂声；
  - 推荐精修预设：`satisfying` 或 `brushing`（极轻降噪 1–2 dB，严禁噪声门吞噬细气泡）。
- **微缩美食 / 舒缓烹饪**：
  - 主体声：微火滋滋声、轻拌勺碰碗；
  - 细节声：热气蒸腾、微小切菜节奏；
  - 环境声：温暖安静室内底声；
  - 推荐精修预设：`sleep`（助眠向，-26 LUFS / -4 dBTP）或 `satisfying`（解压向）。

## 四、选材、署名与时间轴对齐流程

1. **检索与试听素材**：
   - 本地库检索：使用 [sound-search](../sound-search/SKILL.md) 的 `match` 或检索制作机已有的 Sonniss / CC0 声库。
   - 在线 CC0 检索：使用 [free-audio](../free-audio/SKILL.md) 搜索并下载，保留 `.free-audio-manifest.json` 与 `CREDITS.md`。
   - 登记入库并保留完整授权信息：
     ```powershell
     .\studio.cmd import-asset "D:\AudioJobs\asmr\cut_crisp.wav" --free-audio
     ```
2. **多轨精确对齐（48 kHz 采样时钟）**：
   - 将画面时间码（秒）换算为 `round(秒 * 48000)`，通过 [audio-director](../audio-director/SKILL.md) 或 `studio.cmd edit` 原子提交多层片段。
   - 连续摩擦或环境铺底如需延展时长，先用 `studio.cmd asmr-loop` 生成等功率交叉淡化无缝循环素材，避免循环衔接点出现咔哒声。
   - 单声道拟音素材需要左右立体声层次时，可在该片段启用 `asmr` 空间定位（关闭 `protectBinaural` 并设置合理 `azimuth` 与 `distance`）；已有真实双耳素材则必须保持 `protectBinaural: true` 与 `spatial.enabled: false`。
3. **移交 `asmr-audio-optimizer` 精修与验收**：
   - 对关键主体轨与细节轨执行 `studio.cmd asmr-analyze`（写出时间轴触发音与异常标记）→ `studio.cmd asmr-apply`（按场景选 `satisfying` / `tapping` / `brushing` / `sleep`）→ `studio.cmd asmr-quality`（复核无真峰值超标与突刺）。
   - 在工作台用「工程混音 / 片段原声」循环试听每个接触点，确认无盖字/无刺耳尖峰后，通过 [audio-render](../audio-render/SKILL.md) 导出 24-bit WAV 母带、等长分轨与 `licenses` 版权清单。

## 五、端到端 PowerShell 编排示例

```powershell
$doc = .\studio.cmd new "微缩水果切割 ASMR" | ConvertFrom-Json
$pid = $doc.id; $rev = $doc.revision

# 1. 新建纹理微细节轨
$t = .\studio.cmd track-add $pid --role foley --name "纹理微细节" --id detail --revision $rev | ConvertFrom-Json
$rev = $t.revision

# 2. 导入并保留 free-audio 署名
$mainAsset = .\studio.cmd import-asset "D:\AudioJobs\asmr\fruit_cut.wav" --free-audio | ConvertFrom-Json
$detailAsset = .\studio.cmd import-asset "D:\AudioJobs\asmr\juice_drip.wav" --free-audio | ConvertFrom-Json

# 3. 按 48 kHz 采样网格精准对齐接触点（示例：第 1.250s 切入，第 1.380s 汁水细节）
$ops = @(
  @{type="add"; asset=$mainAsset.id; track="foley"; start=60000; fadeIn=960; fadeOut=2400},
  @{type="add"; asset=$detailAsset.id; track="detail"; start=66240; gain=-5; fadeIn=1200; fadeOut=2400}
)
$req = Join-Path $env:TEMP ("asmr-foley-" + [guid]::NewGuid() + ".json")
[IO.File]::WriteAllText($req, (ConvertTo-Json -InputObject $ops -Depth 6), [Text.UTF8Encoding]::new($false))
$arranged = .\studio.cmd edit $pid --revision $rev --input $req | ConvertFrom-Json
$rev = $arranged.revision

# 4. 移交 asmr-audio-optimizer 分析并应用解压型预设
$mainClipId = $arranged.document.clips[0].id
$an = .\studio.cmd asmr-analyze $pid $mainClipId --apply-tags --revision $rev | ConvertFrom-Json
$opt = .\studio.cmd asmr-apply $pid $mainClipId --revision $an.revision --preset satisfying | ConvertFrom-Json
.\studio.cmd asmr-quality $pid $mainClipId --mode auto
.\studio.cmd render $pid wav --revision $opt.revision --wait
.\studio.cmd render $pid licenses --revision $opt.revision --wait
```
