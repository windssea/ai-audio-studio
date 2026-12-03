#!/usr/bin/env python3
"""Validate whether a Markdown audio script conforms to the AI Audio Studio
Production Script Standard (v1.1).

Exit codes:
  0 - Conforming (0 errors; warnings may be present)
  2 - Non-conforming (>= 1 error; requires non-destructive rewrite)
  1 - CLI argument or file I/O error
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any


@dataclass
class Issue:
    line: int
    code: str
    message: str
    suggestion: str


SCENE_HEADING_RE = re.compile(r"^##\s+\[SC-(\d{2,3})\](?:\s*(.*))?$")
OVERVIEW_HEADING_RE = re.compile(r"^##\s+0\b.*制作总览")
APPENDIX_A_RE = re.compile(r"^##\s+附录\s*A\b.*(?:分场|总控|节奏|声学)")
APPENDIX_B_RE = re.compile(r"^##\s+附录\s*B\b.*(?:音效|素材|SFX|Cue)")
ANY_H2_RE = re.compile(r"^##\s+")
CODE_FENCE_RE = re.compile(r"^\s*```")
MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
CHECKBOX_RE = re.compile(r"^\s*[-*]\s+\[[ xX]\]\s+")
BRACKET_RE = re.compile(r"\[([^\[\]]+)\]")
PAREN_TECH_RE = re.compile(r"[（(]\s*(SFX|AMB|BGM|PAU)\s*[|｜:：]", re.IGNORECASE)

VALID_SFX_TIMING_PREFIXES = (
    "句前触发",
    "句前",
    "句中压点",
    "句中",
    "句尾衔接",
    "句尾",
    "句底铺垫",
    "句底",
)

VALID_BED_ACTIONS = {"IN", "HOLD", "DUCK", "OUT", "NONE"}

# Pure visual / non-audible action words that should not appear as raw cues in []
VISUAL_ONLY_WORDS = (
    "摆手",
    "微笑",
    "笑笑",
    "盯着",
    "亮起",
    "亮起来",
    "屏幕亮",
    "微光",
    "发光",
    "脸红",
    "耳红",
    "眨眼",
    "点头",
    "摇头",
    "歪头",
    "挑眉",
    "皱眉",
    "耸肩",
    "抿嘴",
    "撇嘴",
    "翻白眼",
    "眼神",
    "目光",
    "对视",
    "挥手",
    "招手",
    "歪向",
    "看了一眼",
    "看向",
    "默默看",
    "静静看",
    "无声笑",
    "比了个",
)

# Audible sound words that indicate a valid acoustic translation inside [SFX | ... | ... | desc]
AUDIBLE_SOUND_HINTS = (
    "声",
    "响",
    "音",
    "按键",
    "开关",
    "敲",
    "拍",
    "踩",
    "脚步",
    "推门",
    "关门",
    "开门",
    "滑",
    "拉",
    "翻",
    "摩擦",
    "衣料",
    "布料",
    "碰",
    "落",
    "放",
    "倒",
    "滴",
    "铃",
    "震动",
    "咔",
    "哒",
    "沙",
    "哗",
    "嗡",
    "嘟",
    "键盘",
    "鼠标",
    "拉链",
    "卡片",
    "纸",
    "杯",
    "椅",
    "风",
    "雨",
    "切",
    "刷",
    "拂",
    "呼",
    "吸",
    "气",
    "咕",
    "滋",
    "脆",
    "裂",
)


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def _find_visual_word(text: str) -> str | None:
    for word in VISUAL_ONLY_WORDS:
        if word in text:
            return word
    return None


def _has_audible_hint(text: str) -> bool:
    return any(hint in text for hint in AUDIBLE_SOUND_HINTS)


def _parse_pau_durations(raw: str) -> tuple[bool, str]:
    """Validate PAU duration like '1.8s', '0.5s', '1.8s-2.2s', '1.8s–2.2s'."""
    cleaned = raw.strip().replace("—", "-").replace("–", "-").replace("~", "-")
    m = re.fullmatch(
        r"(\d+(?:\.\d+)?)\s*(?:s|秒)?(?:\s*-\s*(\d+(?:\.\d+)?)\s*(?:s|秒)?)?",
        cleaned,
        re.IGNORECASE,
    )
    if not m:
        return False, f"无法解析停顿时长 '{raw.strip()}'（需使用如 1.8s 或 1.5s–2.0s 的秒数格式）"
    start_s = float(m.group(1))
    end_s = float(m.group(2)) if m.group(2) is not None else start_s
    if start_s <= 0 or end_s <= 0:
        return False, f"停顿时长必须大于 0s（当前为 '{raw.strip()}'）"
    if start_s > end_s:
        return False, f"停顿时长范围起点大于终点（当前为 '{raw.strip()}'）"
    if end_s > 30.0:
        return False, f"单次停顿时长 {end_s}s 过长（建议拆分为明确转场或 <= 30s）"
    if "s" not in cleaned.lower() and "秒" not in cleaned:
        return False, f"停顿时长缺少秒单位 s（当前为 '{raw.strip()}'，建议写成 '{raw.strip()}s'）"
    return True, ""


def _count_spoken_chars(line: str) -> int:
    """Count visible spoken dialogue characters after stripping stage/tech markup."""
    text = MD_LINK_RE.sub(r"\1", line)
    # Remove standard inline bracket tags and role prefixes and acting parentheses
    text = BRACKET_RE.sub("", text)
    text = re.sub(r"【[^】]*】", "", text)
    text = re.sub(r"（[^）]*）", "", text)
    text = re.sub(r"\([^)]*\)", "", text)
    text = re.sub(r"[*_~`>]", "", text)
    text = re.sub(r"[\s，。！？、；：……—·,.!?;:\"'“”‘’\-]+", "", text)
    return len(text)


def _has_markdown_table(lines: list[str], start_idx: int, end_idx: int) -> bool:
    """Check whether lines[start_idx:end_idx] contain a markdown table with at least 1 data row."""
    table_lines = [
        ln.strip()
        for ln in lines[start_idx:end_idx]
        if ln.strip().startswith("|") and ln.strip().endswith("|")
    ]
    if len(table_lines) < 3:
        return False
    # Second line of a markdown table should be separator row containing ---
    for i in range(len(table_lines) - 2):
        sep = table_lines[i + 1]
        if re.fullmatch(r"\|[\s:\-|]+\|", sep) and "---" in sep:
            # Ensure data row isn't purely placeholders or empty pipes
            data_cells = [c.strip() for c in table_lines[i + 2].strip("|").split("|")]
            if any(data_cells):
                return True
    return False


def check_script(path: Path, max_line_chars: int = 60) -> dict[str, Any]:
    raw_text = path.read_text(encoding="utf-8-sig")
    lines = raw_text.splitlines()

    errors: list[Issue] = []
    warnings: list[Issue] = []

    # Locate top-level H2 sections while skipping fenced code blocks
    h2_sections: list[tuple[int, str]] = []  # (0-based line index, line text)
    in_code = False
    for idx, line in enumerate(lines):
        if CODE_FENCE_RE.match(line):
            in_code = not in_code
            continue
        if in_code:
            continue
        if ANY_H2_RE.match(line):
            h2_sections.append((idx, line.strip()))

    def section_range(sec_pos: int) -> tuple[int, int]:
        start = h2_sections[sec_pos][0]
        end = h2_sections[sec_pos + 1][0] if sec_pos + 1 < len(h2_sections) else len(lines)
        return start, end

    # 1. Check Overview section (## 0. 制作总览)
    overview_idx: int | None = None
    appendix_a_idx: int | None = None
    appendix_b_idx: int | None = None
    scene_positions: list[tuple[int, str, str]] = []  # (sec_pos, sc_num, title)

    for pos, (line_idx, text) in enumerate(h2_sections):
        if OVERVIEW_HEADING_RE.match(text) and overview_idx is None:
            overview_idx = pos
        elif APPENDIX_A_RE.match(text) and appendix_a_idx is None:
            appendix_a_idx = pos
        elif APPENDIX_B_RE.match(text) and appendix_b_idx is None:
            appendix_b_idx = pos
        else:
            m = SCENE_HEADING_RE.match(text)
            if m:
                scene_positions.append((pos, m.group(1), (m.group(2) or "").strip()))

    if overview_idx is None:
        errors.append(
            Issue(
                line=1,
                code="missing_overview",
                message="缺少 `## 0. 制作总览` 章节（需说明题材基调、双耳坐标、四轨基线与 CV 录音纪律）。",
                suggestion="在台本开头补充 `## 0. 制作总览（录音与后期共用）`，明确四轨基线与 10–15s Room Tone 纪律。",
            )
        )
    else:
        ov_start, ov_end = section_range(overview_idx)
        ov_text = "\n".join(lines[ov_start:ov_end])
        if not re.search(r"Room\s*Tone|房间底声|房间底噪|纯底声", ov_text, re.IGNORECASE):
            errors.append(
                Issue(
                    line=ov_start + 1,
                    code="missing_room_tone_rule",
                    message="`## 0. 制作总览` 未写明开录前 10–15s 纯房间底声（Room Tone）录制纪律。",
                    suggestion="在制作总览中补充：CV 正式开录前静默录制 10–15s 纯房间底声（Room Tone），后期严禁插入死寂零电平。",
                )
            )
        track_hits = sum(
            1
            for pat in (
                r"01[_\s]|VO|对白|dialogue",
                r"02[_\s]|AMB|环境|ambience",
                r"03[_\s]|SFX|拟音|foley",
                r"04[_\s]|BGM|配乐|bgm",
            )
            if re.search(pat, ov_text, re.IGNORECASE)
        )
        if track_hits < 3 and "四轨" not in ov_text:
            errors.append(
                Issue(
                    line=ov_start + 1,
                    code="missing_four_track_baseline",
                    message="`## 0. 制作总览` 缺少四轨工程基线说明（01 VO / 02 AMB / 03 SFX / 04 BGM）。",
                    suggestion="补充四轨工程基线，明确对白响度目标（常规 -18~-20 LUFS-I 或 ASMR -23 LUFS / -3 dBTP）及各轨电平层次。",
                )
            )
        if re.search(r"ASMR|双耳|贴耳", ov_text, re.IGNORECASE) and re.search(r"-16\s*LUFS", ov_text, re.IGNORECASE):
            warnings.append(
                Issue(
                    line=ov_start + 1,
                    code="asmr_loudness_too_hot",
                    message="制作总览提及 ASMR/双耳场景，却采用了播客级 -16 LUFS 目标。",
                    suggestion="ASMR 模式建议改为 -21 ~ -26 LUFS（常用 -23 LUFS）与 -3 ~ -4 dBTP，并联动 asmr-audio-optimizer 三大保护开关。",
                )
            )

    # 2. Check Scenes & per-scene metadata blocks
    seen_scenes: set[str] = set()
    if not scene_positions:
        errors.append(
            Issue(
                line=1,
                code="missing_scenes",
                message="未检测到规范分场标题（如 `## [SC-01] 场次名`）。",
                suggestion="按物理空间变化、听觉密度突变或情绪转折拆分为 `## [SC-01]`、`## [SC-02]` 等场次。",
            )
        )
    else:
        for expected_idx, (pos, sc_num, _title) in enumerate(scene_positions, start=1):
            sc_start, sc_end = section_range(pos)
            sc_id = f"SC-{sc_num}"
            if sc_id in seen_scenes:
                errors.append(
                    Issue(
                        line=sc_start + 1,
                        code="duplicate_scene_id",
                        message=f"分场编号 `[{sc_id}]` 重复出现。",
                        suggestion="保持分场编号唯一且顺序递增（SC-01, SC-02, ...）。",
                    )
                )
            seen_scenes.add(sc_id)
            if int(sc_num) != expected_idx:
                warnings.append(
                    Issue(
                        line=sc_start + 1,
                        code="nonsequential_scene_id",
                        message=f"分场编号 `[{sc_id}]` 与顺位 SC-{expected_idx:02d} 不一致。",
                        suggestion="建议按顺序编号，便于与附录 A 总控表核对。",
                    )
                )

            # Inspect scene header blockquote metadata (consecutive '>' or blank lines right after heading)
            meta_lines: list[str] = []
            for ln in lines[sc_start + 1 : min(sc_end, sc_start + 16)]:
                stripped = ln.strip()
                if not stripped:
                    if meta_lines:
                        break
                    continue
                if stripped.startswith(">"):
                    meta_lines.append(stripped)
                else:
                    break
            meta_text = "\n".join(meta_lines)
            if not re.search(r"空间|动线|耳位|机位|POV|场景", meta_text):
                errors.append(
                    Issue(
                        line=sc_start + 1,
                        code="missing_scene_space",
                        message=f"`[{sc_id}]` 缺少空间与动线/耳位信息块（`> **空间与动线**：...`）。",
                        suggestion="在分场标题下方用引用块注明场景空间、听众双耳坐标（POV）与角色移动动线。",
                    )
                )
            if "麦距" not in meta_text:
                errors.append(
                    Issue(
                        line=sc_start + 1,
                        code="missing_scene_mic_distance",
                        message=f"`[{sc_id}]` 缺少麦距基准标注（`> **麦距基准**：...`）。",
                        suggestion="在场景信息块标明远距/中距/近距/贴耳基准，供 CV 录音与后期空间处理对照。",
                    )
                )
            if "听觉密度" not in meta_text:
                errors.append(
                    Issue(
                        line=sc_start + 1,
                        code="missing_scene_density",
                        message=f"`[{sc_id}]` 缺少听觉密度级别标注（`> **听觉密度**：高/中/低`）。",
                        suggestion="在场景信息块标明听觉密度（高 / 中 / 低·极静），防止对话段音效铺得过满。",
                    )
                )

    # Determine which line ranges are body content (all lines outside overview & appendices, or entire file if no scenes)
    excluded_ranges: list[tuple[int, int]] = []
    if overview_idx is not None:
        excluded_ranges.append(section_range(overview_idx))
    if appendix_a_idx is not None:
        excluded_ranges.append(section_range(appendix_a_idx))
    if appendix_b_idx is not None:
        excluded_ranges.append(section_range(appendix_b_idx))

    def in_excluded(idx: int) -> bool:
        return any(a <= idx < b for a, b in excluded_ranges)

    # 3, 4, 5, 6, 8: Scan body lines for brackets, SFX, PAU, AMB/BGM pairing, and long dialogue lines
    sfx_count = 0
    pau_count = 0
    amb_events = 0
    bgm_events = 0
    bed_state: dict[str, dict[str, Any] | None] = {"AMB": None, "BGM": None}

    in_code = False
    for idx, line in enumerate(lines):
        if CODE_FENCE_RE.match(line):
            in_code = not in_code
            continue
        if in_code or in_excluded(idx):
            continue

        stripped = line.strip()
        if not stripped or stripped == "---" or stripped.startswith("#"):
            continue
        if CHECKBOX_RE.match(line):
            continue
        if stripped.startswith("|") and stripped.endswith("|"):
            continue

        line_no = idx + 1

        # Detect technical tags accidentally written inside () or （）
        m_paren = PAREN_TECH_RE.search(line)
        if m_paren:
            errors.append(
                Issue(
                    line=line_no,
                    code="tech_tag_in_parentheses",
                    message=f"技术标记 `{m_paren.group(1)}` 误写进了圆括号 `()`/`（）`。",
                    suggestion="圆括号仅用于 CV 演绎语气、麦距和口腔副语言；AMB/BGM/SFX/PAU 必须使用方括号 `[]`。",
                )
            )

        # Strip markdown links before inspecting []
        line_no_links = MD_LINK_RE.sub(r"\1", line)
        brackets = list(BRACKET_RE.finditer(line_no_links))

        for bm in brackets:
            content = bm.group(1).strip()
            if not content:
                continue

            # Ignore scene ID references if somehow repeated in inline note? No, SC-XX belongs in heading.
            upper = content.upper()

            # Check AMB / BGM
            if re.match(r"^(AMB|BGM)\b", upper):
                kind = upper[:3]
                if kind == "AMB":
                    amb_events += 1
                else:
                    bgm_events += 1

                if not stripped.startswith(">"):
                    warnings.append(
                        Issue(
                            line=line_no,
                            code="bed_not_blockquote",
                            message=f"`[{content}]` 未使用引用块 `> ` 单独成行标注。",
                            suggestion=f"建议将 `{kind}` 控制行写为 `> [{kind} | IN/HOLD/DUCK/OUT/NONE | 淡变时长] 描述` 单独成行高亮。",
                        )
                    )

                parts = [p.strip() for p in re.split(r"[|｜]", content)]
                if len(parts) < 2 or not parts[1]:
                    errors.append(
                        Issue(
                            line=line_no,
                            code="invalid_bed_format",
                            message=f"`[{content}]` 缺少状态动作（需为 IN / HOLD / DUCK / OUT / NONE）。",
                            suggestion=f"请改为 `> [{kind} | IN | Fade 1.0s] 描述` 或 `> [{kind} | NONE] 无`。",
                        )
                    )
                    continue

                action = parts[1].upper()
                if action not in VALID_BED_ACTIONS:
                    errors.append(
                        Issue(
                            line=line_no,
                            code="invalid_bed_action",
                            message=f"`[{content}]` 中的 `{kind}` 动作 `{parts[1]}` 不合法。",
                            suggestion="合法动作为 `IN`、`HOLD`、`DUCK`、`OUT`、`NONE`。",
                        )
                    )
                    continue

                if action == "IN":
                    if bed_state[kind] is not None:
                        prev = bed_state[kind]
                        warnings.append(
                            Issue(
                                line=line_no,
                                code=f"{kind.lower()}_reopened_without_out",
                                message=f"第 {prev['line']} 行开启的 `{kind} IN` 尚未 `OUT`，此处再次执行 `{kind} IN`。",
                                suggestion=f"切换环境或配乐前建议显式写出 `> [{kind} | OUT | Fade Xs]`，避免两段底声误叠。",
                            )
                        )
                    bed_state[kind] = {"line": line_no, "raw": content}
                elif action in ("HOLD", "DUCK"):
                    if bed_state[kind] is None:
                        warnings.append(
                            Issue(
                                line=line_no,
                                code=f"{kind.lower()}_active_without_in",
                                message=f"`[{content}]` 在未先执行 `{kind} IN` 的情况下使用了 `{action}`。",
                                suggestion=f"请确认前文已用 `> [{kind} | IN | ...]` 开启底声。",
                            )
                        )
                elif action == "OUT":
                    if bed_state[kind] is None:
                        warnings.append(
                            Issue(
                                line=line_no,
                                code=f"{kind.lower()}_out_without_in",
                                message=f"`[{content}]` 执行了 `{kind} OUT`，但前文未找到对应的 `{kind} IN`。",
                                suggestion=f"请核对 `{kind}` 进出点是否配对。",
                            )
                        )
                    bed_state[kind] = None
                elif action == "NONE":
                    if bed_state[kind] is not None:
                        prev = bed_state[kind]
                        errors.append(
                            Issue(
                                line=prev["line"],
                                code=f"unclosed_{kind.lower()}",
                                message=f"第 {prev['line']} 行开启的 `{kind} IN` 在第 {line_no} 行切入 `{kind} NONE` 前未闭合（缺少 `OUT`）。",
                                suggestion=f"在上一场结尾或转场处补充 `> [{kind} | OUT | Fade Xs] ...` 收净底声。",
                            )
                        )
                        bed_state[kind] = None
                continue

            # Check SFX
            if re.match(r"^SFX\b", upper):
                sfx_count += 1
                parts = [p.strip() for p in re.split(r"[|｜]", content)]
                if len(parts) != 4 or any(not p for p in parts):
                    errors.append(
                        Issue(
                            line=line_no,
                            code="invalid_sfx_format",
                            message=f"`[{content}]` 不符合四段式 SFX 语法 `[SFX | 触发时机 | 方位/距离 | 声音描述]`。",
                            suggestion="请写全四段，例如 `[SFX | 句前触发 | 正前·近 | 推开木门与风铃轻响]`。",
                        )
                    )
                    continue
                timing, space, desc = parts[1], parts[2], parts[3]
                if not any(timing.startswith(prefix) for prefix in VALID_SFX_TIMING_PREFIXES):
                    errors.append(
                        Issue(
                            line=line_no,
                            code="invalid_sfx_timing",
                            message=f"`[{content}]` 的触发时机 `{timing}` 不在规范的 4 类锚点内。",
                            suggestion="触发时机须使用：`句前触发`、`句中压点`、`句尾衔接`、`句底铺垫`（可附秒数如 `句尾0.2s`）。",
                        )
                    )
                vis = _find_visual_word(desc)
                if vis and not _has_audible_hint(desc):
                    errors.append(
                        Issue(
                            line=line_no,
                            code="visual_sfx_description",
                            message=f"`[{content}]` 的声音描述包含纯视觉/无声词 `{vis}`，且未转译为可听声源。",
                            suggestion="纯视觉动作请删除音效、改为 `（）` 表演提示或 `[PAU]` 留白，或转译为具体物理发声（如按键声、衣料声）。",
                        )
                    )
                continue

            # Check PAU
            if re.match(r"^PAU\b", upper):
                pau_count += 1
                m_pau = re.match(r"^PAU\s*[:：]\s*(.+)$", content, re.IGNORECASE)
                if not m_pau:
                    errors.append(
                        Issue(
                            line=line_no,
                            code="invalid_pau_format",
                            message=f"`[{content}]` 格式不规范，需使用 `[PAU: 1.8s | 留白原因]`。",
                            suggestion="请使用标准写法，例如 `[PAU: 1.8s | 听众隐性台词：“……”]`。",
                        )
                    )
                    continue
                pau_parts = [p.strip() for p in re.split(r"[|｜]", m_pau.group(1), maxsplit=1)]
                ok_dur, dur_msg = _parse_pau_durations(pau_parts[0])
                if not ok_dur:
                    errors.append(
                        Issue(
                            line=line_no,
                            code="invalid_pau_duration",
                            message=f"`[{content}]`：{dur_msg}。",
                            suggestion="按 L1–L5 标尺填入具体秒数，例如 `0.5s`、`1.8s`、`2.0s–2.5s`。",
                        )
                    )
                if len(pau_parts) < 2 or not pau_parts[1]:
                    errors.append(
                        Issue(
                            line=line_no,
                            code="missing_pau_reason",
                            message=f"`[{content}]` 缺少留白原因或听众隐性台词说明。",
                            suggestion="在时长后补充 `| 留白原因`，便于 CV 把握情绪与后期核对间隔。",
                        )
                    )
                continue

            # Any other bracket content is non-standard
            vis = _find_visual_word(content)
            if vis:
                errors.append(
                    Issue(
                        line=line_no,
                        code="visual_word_in_brackets",
                        message=f"方括号 `[{content}]` 混入了纯视觉/无声描写（命中 `{vis}`）。",
                        suggestion="剔除无声视觉音效，改为 `（）` 内的 CV 表演提示、`[PAU]` 留白，或转译为有声物理动作 `[SFX | 触发时机 | 方位/距离 | 声音描述]`。",
                    )
                )
            else:
                errors.append(
                    Issue(
                        line=line_no,
                        code="nonstandard_bracket_tag",
                        message=f"方括号 `[{content}]` 不是标准标签（仅允许 `SC-XX` / `AMB` / `BGM` / `SFX` / `PAU`）。",
                        suggestion="若是 CV 表演/口腔动作请改用圆括号 `（）`；若是后期贴音请改为四段式 `[SFX | 触发时机 | 方位/距离 | 声音描述]`。",
                    )
                )

        # 8. Check long unsplit dialogue lines (warning)
        if not stripped.startswith(">") and not re.fullmatch(r"(?:\[[^\[\]]+\]\s*)+", stripped):
            spoken_len = _count_spoken_chars(line)
            if spoken_len > max_line_chars:
                warnings.append(
                    Issue(
                        line=line_no,
                        code="long_dialogue_line",
                        message=f"单行对白较长（约 {spoken_len} 字，超过建议阈值 {max_line_chars} 字），疑似未按气口拆行。",
                        suggestion="建议按语义与换气位置拆分为多行，并在停顿处补充 `[PAU]` 或 `（）` 气口提示，便于 CV 顺读与后期剪辑。",
                    )
                )

    # Check global PAU presence
    if pau_count == 0:
        errors.append(
            Issue(
                line=1,
                code="missing_pau_markers",
                message="全篇未检测到任何量化声音间隔标记 `[PAU: Xs | 原因]`。",
                suggestion="在听众隐性台词、动作耗时和转场处按 L1–L5 标尺补充 `[PAU: Xs | 原因]`。",
            )
        )

    # 6. Check unclosed AMB / BGM at end of script
    for kind in ("AMB", "BGM"):
        if bed_state[kind] is not None:
            prev = bed_state[kind]
            errors.append(
                Issue(
                    line=prev["line"],
                    code=f"unclosed_{kind.lower()}",
                    message=f"第 {prev['line']} 行开启的 `{kind} IN` 到文末仍未闭合（缺少对应的 `{kind} OUT`）。",
                    suggestion=f"在场景切换或全片结尾补充 `> [{kind} | OUT | Fade Xs] ...`，确保背景音有进必有出。",
                )
            )

    # 7. Check Appendix A & Appendix B
    if appendix_a_idx is None:
        errors.append(
            Issue(
                line=len(lines) or 1,
                code="missing_appendix_a",
                message="文末缺少 `## 附录 A：分场声学与节奏总控表`。",
                suggestion="在文末补充包含场次、场景、听觉密度、AMB、BGM、麦距变化与情绪节点的 Markdown 总控表。",
            )
        )
    else:
        a_start, a_end = section_range(appendix_a_idx)
        if not _has_markdown_table(lines, a_start, a_end):
            errors.append(
                Issue(
                    line=a_start + 1,
                    code="empty_appendix_a",
                    message="`## 附录 A` 缺少有效的 Markdown 表格数据行。",
                    suggestion="在附录 A 下填入与正文分场一致的表格内容。",
                )
            )

    if appendix_b_idx is None:
        errors.append(
            Issue(
                line=len(lines) or 1,
                code="missing_appendix_b",
                message="文末缺少 `## 附录 B：后期音效素材清单（SFX Cue Sheet）`。",
                suggestion="在文末补充后期音效素材清单表，列出序号、轨道、拟音名称、出现场次与声学/声像建议。",
            )
        )
    else:
        b_start, b_end = section_range(appendix_b_idx)
        b_text = "\n".join(lines[b_start:b_end])
        has_table = _has_markdown_table(lines, b_start, b_end)
        explicitly_none = bool(re.search(r"无后期拟音|无\s*SFX", b_text, re.IGNORECASE))
        if not has_table and not (sfx_count == 0 and explicitly_none):
            errors.append(
                Issue(
                    line=b_start + 1,
                    code="empty_appendix_b",
                    message="`## 附录 B` 缺少有效的后期音效素材清单表格。",
                    suggestion="将正文全部 `[SFX]` 及环境/配乐需求汇总到附录 B 表格，便于下游检索素材与署名。",
                )
            )

    conforming = len(errors) == 0
    exit_code = 0 if conforming else 2

    return {
        "file": str(path),
        "conforming": conforming,
        "exitCode": exit_code,
        "summary": {
            "errors": len(errors),
            "warnings": len(warnings),
            "scenes": len(scene_positions),
            "sfxCount": sfx_count,
            "pauCount": pau_count,
            "ambEvents": amb_events,
            "bgmEvents": bgm_events,
            "hasOverview": overview_idx is not None,
            "hasAppendixA": appendix_a_idx is not None,
            "hasAppendixB": appendix_b_idx is not None,
        },
        "errors": [asdict(e) for e in errors],
        "warnings": [asdict(w) for w in warnings],
        "nextAction": (
            "台本符合录音与后期剪辑制作台本规范，无需破坏性重写，可直接进入录音、选材或 AI Audio Studio 多轨剪辑。"
            if conforming
            else "台本尚未符合制作台本规范；请保留原稿不覆盖，按 audio-script-standardizer 六步法改写为 `<原名>_制作台本.md` 后重新运行本脚本直至退出码为 0。"
        ),
    }


def _print_human_report(report: dict[str, Any]) -> None:
    status = "PASS（符合制作台本规范）" if report["conforming"] else "FAIL（需改写为标准制作台本）"
    s = report["summary"]
    print(f"[{status}] {report['file']}")
    print(
        f"统计：分场 {s['scenes']} | SFX {s['sfxCount']} | PAU {s['pauCount']} | "
        f"AMB {s['ambEvents']} | BGM {s['bgmEvents']} | "
        f"错误 {s['errors']} | 提醒 {s['warnings']}"
    )
    if report["errors"]:
        print("\n错误项（必须修正）：")
        for idx, item in enumerate(report["errors"], start=1):
            print(f"  {idx}. [第 {item['line']} 行] ({item['code']}) {item['message']}")
            print(f"     建议：{item['suggestion']}")
    if report["warnings"]:
        print("\n优化提醒（建议关注）：")
        for idx, item in enumerate(report["warnings"], start=1):
            print(f"  {idx}. [第 {item['line']} 行] ({item['code']}) {item['message']}")
            print(f"     建议：{item['suggestion']}")
    print(f"\n下一步：{report['nextAction']}")


def main(argv: list[str] | None = None) -> int:
    _configure_stdio()
    parser = argparse.ArgumentParser(
        description="校验 Markdown 音频台本是否符合 AI Audio Studio 录音剪辑制作台本规范（v1.1）。"
    )
    parser.add_argument("path", help="待检查的台本文件路径（UTF-8 Markdown/文本）")
    parser.add_argument("--json", action="store_true", dest="as_json", help="输出结构化 JSON 报告")
    parser.add_argument(
        "--max-line-chars",
        type=int,
        default=60,
        help="单行台词建议最大字数（超出仅提示拆气口 warning，默认 60）",
    )
    args = parser.parse_args(argv)

    script_path = Path(args.path)
    if not script_path.exists() or not script_path.is_file():
        msg = {"error": f"找不到台本文件：{script_path}", "exitCode": 1}
        if args.as_json:
            print(json.dumps(msg, ensure_ascii=False, indent=2))
        else:
            print(f"[ERROR] {msg['error']}", file=sys.stderr)
        return 1

    try:
        report = check_script(script_path, max_line_chars=args.max_line_chars)
    except Exception as exc:
        msg = {"error": f"读取或解析台本失败：{exc}", "exitCode": 1}
        if args.as_json:
            print(json.dumps(msg, ensure_ascii=False, indent=2))
        else:
            print(f"[ERROR] {msg['error']}", file=sys.stderr)
        return 1

    if args.as_json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        _print_human_report(report)
    return int(report["exitCode"])


if __name__ == "__main__":
    raise SystemExit(main())
