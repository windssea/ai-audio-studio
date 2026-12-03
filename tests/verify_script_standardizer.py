"""Offline verification for the audio-script-standardizer skill, checker CLI,
all 13 bundled project skills' YAML frontmatter, and relative documentation links.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILLS_DIR = ROOT / ".agents" / "skills"
CHECKER = SKILLS_DIR / "audio-script-standardizer" / "scripts" / "check_script.py"

EXPECTED_13_SKILLS = {
    "asmr-audio-optimizer",
    "asmr-foley-designer",
    "audio-director",
    "audio-editor",
    "audio-production-skill",
    "audio-render",
    "audio-script-standardizer",
    "deepfilternet",
    "ffmpeg-skill",
    "free-audio",
    "sound-search",
    "visual-editor",
    "whisperx",
}

NONCONFORMING_LITERARY_SCRIPT = """\
# 雨夜咖啡馆（文学初稿）

> [AMB | IN | Fade 1.0s] 窗外小雨持续落下

[电脑屏幕亮起]
店员说：欢迎光临，外面雨下得挺大的，要喝点什么热饮吗？今天店里刚烘了一批浅烘豆子，闻起来带一点柑橘和烤杏仁的香气，如果不喝咖啡的话也可以换成热可可或者肉桂苹果茶，我帮你现煮一壶就好，反正晚上客人不多慢慢坐也没关系。
[无奈摆手]
嗯？你说都可以？那我就按自己的拿手配方给你冲一杯啦。
[SFX | 突然响起 | 桌子]
[微笑]
"""

CONFORMING_STANDARD_SCRIPT = """\
# 【制作台本】雨夜书屋的闭店前十分钟

## 0. 制作总览（录音与后期共用）
- **题材与基调**：第一人称治愈系剧情音声 + 双耳贴耳 ASMR 尾声
- **预估成片时长**：约 5 分钟
- **人物与关系**：CV（书屋主理人，温润克制）/ 听众（避雨熟客）
- **声场与机位设定**：
  - 常规段：听众坐于靠窗木桌前，双耳朝向吧台
  - ASMR 尾声：角色坐到左侧并凑近左耳轻语，真实双耳录制保留原相位（`protectBinaural: true`）
- **四轨工程基线**：
  - `01_对白 (dialogue)`：开录前静默录制 15s 纯房间底声（Room Tone）；常规段 `-19 LUFS-I` / `-1.5 dBTP`，ASMR 尾声联动 `asmr-audio-optimizer` 目标 `-23 LUFS` / `-3 dBTP`
  - `02_环境 (ambience)`：物理隔断切换，安静室内沿用原录音房间底声
  - `03_拟音与提示音 (foley/sfx)`：仅留叙事刚需与空间锚点，峰值 `-22 ~ -30 dBFS`
  - `04_配乐 (bgm)`：戏内小音箱轻音乐远置（`-42 dBFS RMS`）
- **CV 录音纪律**：
  1. 正式开录前静默录制 15s 纯房间底声（Room Tone），后期严禁插入死寂零电平。
  2. 遇到 `[PAU]` 保持绝对安静；所有 `[SFX]` 由后期贴音，录音时手不碰桌椅。
  3. 仅录制台词与 `（）` 中的口腔/呼吸副语言，严格按标注切换麦距。

---

## [SC-01] 靠窗木桌 · 递上一杯热可可
> **空间与动线**：雨夜书屋室内；听众坐于靠窗木桌，角色从吧台走近桌边  
> **麦距基准**：中距（15–25cm） ｜ **听觉密度**：中  
> [AMB | IN | Fade 1.2s] 窗外细密雨声隔玻璃传来的柔和底声（偏左·远）  
> [BGM | IN | Fade 2.0s] 戏内木质小音箱慢节奏钢琴轻音乐（偏右·远 · -42 dBFS RMS）

[SFX | 句前触发 | 偏右·中→正前·近 | 缓步踩过木地板的柔和脚步声]
[PAU: 0.8s | 走到桌边停稳]

【店员】（温和带笑 · 中距）雨一时半会儿停不了，先喝点热的吧。
[SFX | 句尾衔接 | 正前·近 | 陶瓷杯轻落木桌托盘的闷润轻响]
[PAU: 1.8s | 听众隐性台词：“谢谢，今天本来准备早点走的”]

【店员】（轻笑一声 · 中距）没关系，我刚好还要整理最后两格书架。
[SFX | 句中压点 | 偏左·近 | 轻按开关声重新点亮桌面台灯]
灯光调暖一点，看书更舒服。

> [BGM | OUT | Fade 2.5s] 角色关掉吧台小音箱，轻音乐自然收净
> [AMB | HOLD] 保留窗外隔玻璃细雨底声

---

## [SC-02] 桌边低语 · 双耳贴耳助眠尾声（ASMR 模式）
> **空间与动线**：书屋打烊更静；角色坐到听众左侧翻开诗集，随后缓移至左耳贴耳低语  
> **麦距基准**：近距（8–12cm）→ 贴耳·左耳L（3–5cm） ｜ **听觉密度**：低（极静）  
> [AMB | DUCK | Fade 1.0s] 窗外雨声压低 4 dB，仅作极轻空间空气感  
> [BGM | NONE] 无配乐

[SFX | 句前触发 | 左耳L·近 | 纸质书页轻轻翻动一页的柔沙声]
[PAU: 1.2s | 翻到折角页并短暂停顿]

（放慢语速 · 近距 · 偏左）这首小诗写的就是今晚这样的雨夜。
[PAU: 1.6s | 听众微微倾身聆听]

（气声轻呼 · 贴耳·左耳L）闭上眼睛休息几分钟吧，雨停了我叫你。
[SFX | 句尾0.2s | 左耳L→右耳R·近 | 轻柔合上精装书本的沉稳摩擦声]
[PAU: 3.0s | 静默留白，保留自然呼吸与房间底声尾韵]

> [AMB | OUT | Fade 3.0s] 窗外雨声平滑淡出收尾

---

## 附录 A：分场声学与节奏总控表
| 场次 | 场景 | 听觉密度 | 环境音 (AMB) | 配乐 (BGM) | 麦距变化 | 情绪节点 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| SC-01 | 靠窗木桌 | 中 | 窗外隔玻璃雨声 IN | 戏内钢琴轻音乐 IN→OUT | 中距 | 避雨热饮、放松寒暄 |
| SC-02 | 桌边低语 | 低（极静） | 雨声 DUCK→OUT | 无 | 近距→贴耳左耳L | 翻书伴读、轻语助眠 |

## 附录 B：后期音效素材清单（SFX Cue Sheet）
| 序号 | 轨道 | 拟音/素材名称 | 出现场次 | 声学与声像处理建议 |
| :---: | :---: | :--- | :--- | :--- |
| 01 | 环境 (`ambience`) | 隔窗细雨底声 | SC-01, SC-02 | 偏左远置，SC-02 压低 4 dB 后 3s 淡出 |
| 02 | 配乐 (`bgm`) | 慢节奏钢琴轻音乐 | SC-01 | 戏内音箱感，偏右远置，-42 dBFS RMS |
| 03 | 拟音 (`foley`) | 木地板缓步脚步声 | SC-01 | 偏右向正前移近，柔化高频 |
| 04 | 拟音 (`foley`) | 陶瓷杯落木桌托盘 | SC-01 | 正前近距，句尾衔接 |
| 05 | 拟音 (`foley`) | 台灯按键开关声 | SC-01 | 偏左近距，清脆单次点击 |
| 06 | 拟音 (`foley`) | 纸质书页翻动与合书声 | SC-02 | 左耳L近距及缓移，启用 ASMR 瞬态保护 |
"""


def run_checker(script_path: Path, *extra_args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(CHECKER), str(script_path), *extra_args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        env={**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"},
        timeout=30,
    )


def parse_simple_frontmatter(text: str) -> dict[str, str]:
    """Parse minimal YAML frontmatter (name & description) using stdlib only."""
    m = re.match(r"^---\r?\n(.*?)\r?\n---", text, re.S)
    assert m, "Missing YAML frontmatter delimiters ---"
    fm: dict[str, str] = {}
    current_key: str | None = None
    for raw_line in m.group(1).splitlines():
        if not raw_line.strip() or raw_line.lstrip().startswith("#"):
            continue
        if raw_line.startswith((" ", "\t")) and current_key:
            fm[current_key] = (fm[current_key] + " " + raw_line.strip()).strip()
            continue
        if ":" in raw_line:
            k, v = raw_line.split(":", 1)
            k = k.strip()
            v = v.strip()
            if v in ("|", ">", "|-", ">-"):
                v = ""
            elif len(v) >= 2 and v[0] == v[-1] and v[0] in ("'", '"'):
                v = v[1:-1]
            fm[k] = v
            current_key = k
    return fm


def verify_checker_behavior(work: Path) -> dict:
    # Test 1: Non-conforming literary script -> exit code 2
    bad_file = work / "literary_draft.md"
    bad_file.write_text(NONCONFORMING_LITERARY_SCRIPT, encoding="utf-8")
    res_bad = run_checker(bad_file, "--json")
    assert res_bad.returncode == 2, f"Expected exit 2, got {res_bad.returncode}: {res_bad.stdout}\n{res_bad.stderr}"
    bad_report = json.loads(res_bad.stdout)
    assert bad_report["conforming"] is False
    bad_codes = {e["code"] for e in bad_report["errors"]}
    for required_err in (
        "missing_overview",
        "missing_scenes",
        "visual_word_in_brackets",
        "invalid_sfx_format",
        "missing_pau_markers",
        "unclosed_amb",
        "missing_appendix_a",
        "missing_appendix_b",
    ):
        assert required_err in bad_codes, f"Expected error code {required_err}, got {sorted(bad_codes)}"
    bad_warn_codes = {w["code"] for w in bad_report["warnings"]}
    assert "long_dialogue_line" in bad_warn_codes, f"Expected long_dialogue_line warning, got {sorted(bad_warn_codes)}"

    # Test 2: Conforming v1.1 production script (regular + multi-role + ASMR) -> exit code 0
    good_file = work / "rainy_bookshop_制作台本.md"
    good_file.write_text(CONFORMING_STANDARD_SCRIPT, encoding="utf-8")
    res_good = run_checker(good_file, "--json")
    assert res_good.returncode == 0, f"Expected exit 0, got {res_good.returncode}: {res_good.stdout}\n{res_good.stderr}"
    good_report = json.loads(res_good.stdout)
    assert good_report["conforming"] is True
    assert good_report["summary"]["errors"] == 0
    assert good_report["summary"]["scenes"] == 2
    assert good_report["summary"]["sfxCount"] == 5
    assert good_report["summary"]["pauCount"] == 5

    # Human-readable output smoke check
    res_human = run_checker(good_file)
    assert res_human.returncode == 0 and "PASS" in res_human.stdout

    # Missing file -> exit code 1
    res_missing = run_checker(work / "does_not_exist.md", "--json")
    assert res_missing.returncode == 1

    return {
        "badScriptErrorCodes": sorted(bad_codes),
        "badScriptWarningCodes": sorted(bad_warn_codes),
        "goodScriptSummary": good_report["summary"],
    }


def verify_all_13_skills_and_docs() -> dict:
    skill_files = sorted(SKILLS_DIR.glob("*/SKILL.md"))
    found_names: list[str] = []
    for sf in skill_files:
        text = sf.read_text(encoding="utf-8")
        fm = parse_simple_frontmatter(text)
        assert fm.get("name"), f"Missing name in {sf}"
        assert fm.get("description"), f"Missing description in {sf}"
        assert fm["name"] == sf.parent.name, f"Frontmatter name {fm['name']} != dir {sf.parent.name}"
        found_names.append(fm["name"])

    assert set(found_names) == EXPECTED_13_SKILLS, (
        f"Expected 13 skills {sorted(EXPECTED_13_SKILLS)}, found {sorted(found_names)}"
    )

    docs_to_check = [
        ROOT / "README.md",
        ROOT / "AGENTS.md",
        ROOT / "docs" / "TECHNICAL_PLAN.md",
        SKILLS_DIR / "audio-script-standardizer" / "SKILL.md",
        SKILLS_DIR / "audio-script-standardizer" / "references" / "standard-spec.md",
    ]
    checked_links = 0
    for doc in docs_to_check:
        content = doc.read_text(encoding="utf-8")
        # Public repo hygiene check: ensure no local personal Windows user paths leaked
        assert not re.search(r"C:\\Users\\windssea", content, re.IGNORECASE), (
            f"Personal local path leaked in {doc}"
        )
        for target in re.findall(r"\[[^\]]+\]\(([^)]+)\)", content):
            if target.startswith(("http://", "https://", "#", "mailto:")):
                continue
            rel = target.split("#", 1)[0].strip()
            if not rel:
                continue
            resolved = (doc.parent / rel).resolve()
            assert resolved.exists(), f"Broken relative link in {doc}: {target} -> {resolved}"
            checked_links += 1

    return {"skillCount": len(found_names), "skills": found_names, "checkedLinks": checked_links}


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="studio-script-std-") as tmp:
        checker_report = verify_checker_behavior(Path(tmp))
    docs_report = verify_all_13_skills_and_docs()
    result = {"ok": True, "checker": checker_report, "skillsAndDocs": docs_report}
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
