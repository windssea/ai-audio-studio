# 从外部 Agent 操作 AI Audio Studio

接到制作任务时先读 [README 的初始化、素材导入和交付流程](README.md)，再按任务选择下方 Skill。仓库可以独立克隆。台本和源媒体由制作者在本机提供，实际路径以本次任务为准。使用已有工程时从真实工程 ID 读取当前轨道和片段；新任务可用 [first_edit.py](examples/first_edit.py) 建立可试听的独立草稿。

按 [专业剪辑首选方案](README.md#专业剪辑首选方案) 选择制作工具。从当前克隆的 `.agents/skills/` 读取对应 Skill。原有十个 Skill（五个制作工具 + 五个工作台接口）与两个 ASMR 专属 Skill 全部保留，并新增台本规范化入口 Skill（共十三个项目级 Skill）：

- [audio-script-standardizer](.agents/skills/audio-script-standardizer/SKILL.md) 拿到任何台本时先运行 `scripts/check_script.py <台本路径> --json` 校验规范；若退出码为 `2` 则按 v1.1 标准方案非破坏性改写为 `<原名>_制作台本.md` 并复检至 `0`，再进入录音或工作台多轨剪辑。
- [ffmpeg-skill](.agents/skills/ffmpeg-skill/SKILL.md) 探测、裁切和转换音频，使用本目录的 Python 脚本。
- [audio-production-skill](.agents/skills/audio-production-skill/SKILL.md) 按给定参数执行后期请求。使用随附的 `run.py`，它默认加载同仓的 FFmpeg Skill。
- [free-audio](.agents/skills/free-audio/SKILL.md) 通过 Openverse 找素材，下载后保留清单，执行 `.\studio.cmd import-asset <声音路径> --free-audio` 获得可用于编排的素材 ID。
- [whisperx](.agents/skills/whisperx/SKILL.md) 转写完整源录音并对齐词级时码。执行 `studio.cmd map-transcript 工程ID 片段ID 源转写.json` 获取相应成片时码。
- [deepfilternet](.agents/skills/deepfilternet/SKILL.md) 在独立文件中增强对白。用 `import-asset 增强.wav --derived-from 原素材ID` 保留来源，经对听后可用 `replace-source` 在选中的片段换源。[完整命令](README.md#用-whisperx-对台词用-deepfilternet-处理对白)
- [asmr-audio-optimizer](.agents/skills/asmr-audio-optimizer/SKILL.md) 执行 ASMR 专属非破坏性优化、触发音与异常爆音分析、六套预设与无缝循环，调用 `studio.cmd asmr-analyze / asmr-apply / asmr-quality / asmr-loop`。
- [asmr-foley-designer](.agents/skills/asmr-foley-designer/SKILL.md) 面向场景类 ASMR 与 AI 生成视频配声，完成材质/动作/接触点拆解、主体声/细节声/环境声多轨分层编排并移交 `asmr-audio-optimizer` 精修。

普通处理分轨可以用 `.\studio.cmd import-asset <分轨路径>` 登记。查找声音时参照 [找素材、试听与调用 Skill 的示例](README.md#如何查找素材和调用-skill)，在交付记录里保留实际使用的工具和素材来源。

接到台本时先用 `audio-script-standardizer` 校验并在不合规时非破坏性标准化为制作台本；以对白为主的节目随后做台本与录音校对，再编排环境、拟音和配乐。把不确定的台词或剪点记为带时间码的待听审项。报告中分清实际试听、转写推断和数值检测，提供成片、工程版本与已核验的导出文件。[技术方案与制作流程](docs/TECHNICAL_PLAN.md)

在当前 Windows 仓库中运行 `& '.\Start Studio.cmd' -NoBrowser`，然后调用 `.\studio.cmd`。CLI 使用工作台的本机 HTTP 接口。命令输出 JSON，正常返回码为 0，版本冲突返回码为 3。先运行 `.\studio.cmd projects` 选定工程，再运行 `.\studio.cmd read $id` 获取当前 revision、轨道和片段 ID。浏览器的工程管理窗口也显示工程 ID。

以读取的 revision 提交操作。对同时打开的工作台，成功提交会自动保存并通过 WebSocket 通知浏览器。遇到 409 时读取 currentRevision，重新比较人工编辑，再决定是否重提。不要直接覆盖正在使用的 timeline.json。

- [audio-director](.agents/skills/audio-director/SKILL.md) 读取工程与素材，为用户的剧情制定声音编排并原子提交。
- [audio-editor](.agents/skills/audio-editor/SKILL.md) 裁剪、分割、移动、混音、降噪与识别人声。
- [sound-search](.agents/skills/sound-search/SKILL.md) 搜索、匹配、试听、下载并核对来源许可。
- [visual-editor](.agents/skills/visual-editor/SKILL.md) 检查时间轴，管理任意数量的音轨和片段。
- [audio-render](.agents/skills/audio-render/SKILL.md) 渲染音频、分轨、OTIO 或版权 CSV。

`studio.cmd skills` 列出接口能力。`studio.cmd edit $id --revision $rev --input request.json` 接受 UTF-8 JSON 操作数组。时间轴 JSON 使用每秒 48,000 个整数采样，增益单位 dB。CLI 的 move/split --at 使用秒。完整 Windows 示例及导出格式见 [README](README.md)。
