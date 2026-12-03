import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const [baseUrl, outDir] = process.argv.slice(2);
if (!baseUrl || !outDir) {
  console.error("Usage: node tests/verify_round2_desktop.mjs <baseUrl> <outDir>");
  process.exit(1);
}

const py = path.resolve(".venv/Scripts/python.exe");
const RATE = 48000;
await fs.mkdir(outDir, { recursive: true });

function cli(...args) {
  const out = execFileSync(py, ["scripts/studio.py", "--url", baseUrl, ...args.map(String)], {
    encoding: "utf8",
  });
  return JSON.parse(out);
}

function cliExpectFail(...args) {
  try {
    execFileSync(py, ["scripts/studio.py", "--url", baseUrl, ...args.map(String)], {
      encoding: "utf8",
      stdio: "pipe",
    });
    throw new Error("Expected CLI failure but succeeded: " + args.join(" "));
  } catch (err) {
    return { status: err.status, stdout: String(err.stdout || "") };
  }
}

async function apiPost(endpoint, body) {
  const res = await fetch(baseUrl + endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function apiGet(endpoint) {
  const res = await fetch(baseUrl + endpoint);
  assert.ok(res.ok, `GET ${endpoint} failed with ${res.status}`);
  return res.json();
}

// Generate deterministic WAV fixtures into outDir/_fixtures
const fixDir = path.join(outDir, "_fixtures");
await fs.mkdir(fixDir, { recursive: true });

function makeWav(fileName, durationSec, freq = 440) {
  const filePath = path.join(fixDir, fileName);
  execFileSync("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=${freq}:sample_rate=48000:duration=${durationSec}`,
    "-c:a",
    "pcm_s16le",
    filePath,
  ]);
  return filePath;
}

const longVoicePath = makeWav("对白长段_44s.wav", 44, 330);
const foleyPath = makeWav("脚步声_01.wav", 4, 520);
const shortBreathPath = makeWav("breath_08s.wav", 0.8, 660);
const bgmPath = makeWav("环境配乐_30s.wav", 30, 220);

const longVoiceAsset = cli("import-asset", longVoicePath);
const foleyAsset = cli("import-asset", foleyPath);
const shortAsset = cli("import-asset", shortBreathPath);
const bgmAsset = cli("import-asset", bgmPath);

const proj = cli("new", "二轮审查修复与桌面效率验收");
const pid = proj.id;

// Build structured timeline covering all test scenarios
const seedOps = [
  // Dialogue track: 44s clip with 2s fadeIn and 2s fadeOut starting at 0s
  {
    type: "add",
    track: "dialogue",
    asset: longVoiceAsset.id,
    name: "对白主段",
    start: 0,
    sourceIn: 0,
    sourceOut: 44 * RATE,
    fadeIn: 2 * RATE,
    fadeOut: 2 * RATE,
  },
  // Foley track:
  // 1) 3s clip at 1s with 1.5s fadeIn + 1.5s fadeOut (meets in middle!)
  {
    type: "add",
    track: "foley",
    asset: foleyAsset.id,
    name: "脚步声_01",
    start: 1 * RATE,
    sourceIn: 0,
    sourceOut: 3 * RATE,
    fadeIn: Math.round(1.5 * RATE),
    fadeOut: Math.round(1.5 * RATE),
  },
  // 2) narrow 0.55s clip at 6s (at default 62.5px/s => 34px < 48px)
  {
    type: "add",
    track: "foley",
    asset: shortAsset.id,
    name: "极短气口",
    start: 6 * RATE,
    sourceIn: 0,
    sourceOut: Math.round(0.55 * RATE),
  },
  // 3) clip at 10s for ripple / close-gap
  {
    type: "add",
    track: "foley",
    asset: foleyAsset.id,
    name: "脚步声_02",
    start: 10 * RATE,
    sourceIn: 0,
    sourceOut: 2 * RATE,
  },
  // SFX track: clips at 2s and 8s (for cross-track select/move, snap, ripple)
  {
    type: "add",
    track: "sfx",
    asset: foleyAsset.id,
    name: "开门特效",
    start: 2 * RATE,
    sourceIn: 0,
    sourceOut: 2 * RATE,
  },
  {
    type: "add",
    track: "sfx",
    asset: foleyAsset.id,
    name: "关门特效",
    start: 8 * RATE,
    sourceIn: 0,
    sourceOut: 2 * RATE,
  },
  // BGM track: 30s clip starting at 0s with 3s fadeIn (for half-offscreen handle test)
  {
    type: "add",
    track: "bgm",
    asset: bgmAsset.id,
    name: "背景音乐",
    start: 0,
    sourceIn: 0,
    sourceOut: 30 * RATE,
    fadeIn: 3 * RATE,
  },
  // Extra track for external-delete-during-gap-dialog test (B9)
  {
    type: "track.add",
    id: "temp_track",
    role: "audio",
    name: "临时音轨",
  },
];

let doc = (await apiPost(`/api/projects/${pid}/ops`, { revision: 0, ops: seedOps })).data;
assert.equal(doc.revision, 1);

const clipByName = (d, name) => d.clips.find((c) => c.name === name);
const results = [];
const record = (id, title, details) => {
  results.push({ id, title, passed: true, details });
  console.log(`[PASS] ${id}: ${title} -> ${JSON.stringify(details)}`);
};

const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 760 } });
const page = await context.newPage();

const pageErrors = [];
const http409s = [];
const http400s = [];
page.on("pageerror", (err) => pageErrors.push(err.message));
page.on("response", (res) => {
  if (res.url().includes("/ops")) {
    if (res.status() === 409) http409s.push(res.url());
    if (res.status() === 400) http400s.push(res.url());
  }
});

const btn = (name) => page.getByRole("button", { name, exact: true });
const waitRev = async (rev) => {
  await expect(page.locator(".sync em")).toHaveText("r" + rev, { timeout: 10000 });
};
const readDoc = () => apiGet(`/api/projects/${pid}`);

try {
  await page.goto(`${baseUrl}/?project=${pid}`);
  await waitRev(1);
  await expect(page.locator(".sync")).toContainText("已同步");

  // =========================================================================
  // B1: Split clip with fades -> no ghost curve + drag handle doesn't resurrect
  // =========================================================================
  {
    const mainClip = clipByName(doc, "对白主段");
    const mainEl = page.locator(`[data-id="${mainClip.id}"]`);
    const box = await mainEl.boundingBox();
    // Click right at ~5s (at default 62.5px/s => 312.5px from left)
    await page.mouse.click(box.x + 312, box.y + box.height / 2, { button: "right" });
    await page.locator('[data-menu-id="clip-split-here"]').click();
    await waitRev(2);
    doc = await readDoc();
    const parts = doc.clips
      .filter((c) => c.track === "dialogue")
      .sort((a, b) => a.start - b.start);
    assert.equal(parts.length, 2);
    const [leftPart, rightPart] = parts;
    assert.ok(Array.isArray(leftPart.envelope), "left split part has envelope");
    assert.ok(Array.isArray(rightPart.envelope), "right split part has envelope");

    const leftEl = page.locator(`[data-id="${leftPart.id}"]`);
    const rightEl = page.locator(`[data-id="${rightPart.id}"]`);
    await expect(leftEl.locator(".fade-overlay.fade-in")).toHaveCount(1);
    await expect(leftEl.locator(".fade-overlay.fade-out")).toHaveCount(0);
    await expect(rightEl.locator(".fade-overlay.fade-in")).toHaveCount(0);
    await expect(rightEl.locator(".fade-overlay.fade-out")).toHaveCount(0); // fadeOut is at 42-44s, offscreen right

    await page.screenshot({ path: path.join(outDir, "01-b1-split-no-ghost-fade.png") });

    // Drag left half's fade-in handle slightly and confirm fadeOut is explicitly 0 (no ghost resurrection!)
    await leftEl.click({ position: { x: 180, y: 28 } });
    const fiHandle = leftEl.locator(".fade-handle.in");
    const hBox = await fiHandle.boundingBox();
    await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(hBox.x + hBox.width / 2 - 20, hBox.y + hBox.height / 2, { steps: 5 });
    await page.mouse.up();
    await waitRev(3);
    doc = await readDoc();
    const updatedLeft = doc.clips.find((c) => c.id === leftPart.id);
    assert.equal(updatedLeft.fadeOut, 0, "dragging fadeIn on split left clip must keep cut-side fadeOut at 0");
    assert.equal(updatedLeft.envelope, undefined);

    // Undo both so we keep clean 44s dialogue for later tests? Wait, let's undo twice back to r5
    await btn("撤销").click();
    await waitRev(4);
    await btn("撤销").click();
    await waitRev(5);
    doc = await readDoc();
    record("B1", "分割带淡化片段无幽灵曲线且拖柄不复活假淡化", {
      leftHadZeroGhostFadeOut: true,
      rightHadZeroGhostFadeIn: true,
      fadeOutAfterDrag: updatedLeft.fadeOut,
    });
  }

  // =========================================================================
  // B2: Toolbar / track header click does NOT trap Space playback
  // =========================================================================
  {
    const scaleBefore = await page.locator(".scale-tag").innerText();
    await btn("放大").click();
    const scaleAfterClick = await page.locator(".scale-tag").innerText();
    assert.notEqual(scaleAfterClick, scaleBefore);
    const activeTag = await page.evaluate(() => document.activeElement?.tagName);
    assert.notEqual(activeTag, "BUTTON", "clicking zoom button must not leave focus on button");
    await page.keyboard.press("Space");
    await expect(page.locator(".statusbar > span").first()).toHaveText(/播放|缓冲/, { timeout: 10000 });
    const scaleAfterSpace = await page.locator(".scale-tag").innerText();
    assert.equal(scaleAfterSpace, scaleAfterClick, "Space must not re-trigger Zoom In button");
    await page.keyboard.press("Space");
    await expect(page.locator(".statusbar > span").first()).toHaveText("就绪", { timeout: 5000 });

    // Also test clicking track header Mute button then Space
    await btn("对白 静音").click();
    await waitRev(6);
    await page.keyboard.press("Space");
    await expect(page.locator(".statusbar > span").first()).toHaveText(/播放|缓冲/, { timeout: 10000 });
    doc = await readDoc();
    assert.equal(doc.tracks.find((t) => t.id === "dialogue").muted, true, "Space must not toggle Mute button again");
    await page.keyboard.press("Space");
    await expect(page.locator(".statusbar > span").first()).toHaveText("就绪", { timeout: 5000 });

    // Restore zoom & unmute
    await btn("缩小").click();
    await btn("对白 静音").click();
    await waitRev(7);
    doc = await readDoc();
    record("B2", "点击工具栏与轨头按钮后 Space 始终正常播放/暂停", {
      scaleAfterClick,
      scaleAfterSpace,
      muteKeptIntactOnSpace: true,
    });
  }

  // =========================================================================
  // B8 (part 1 & 2): Narrow clip no fade handles; meeting fades non-overlapping;
  //                  zero deadzone; half-offscreen fade-in handle visible
  // =========================================================================
  {
    // 1. Narrow clip (< 48px at 62.5px/s: 0.55s = 34.4px)
    const narrowClip = clipByName(doc, "极短气口");
    const narrowEl = page.locator(`[data-id="${narrowClip.id}"]`);
    const narrowBox = await narrowEl.boundingBox();
    assert.ok(narrowBox.width < 48, `Expected narrow clip < 48px, got ${narrowBox.width}`);
    await expect(narrowEl.locator(".fade-handle")).toHaveCount(0);

    // 2. Meeting fades (脚步声_01: 3s = 187.5px, fadeIn=1.5s, fadeOut=1.5s)
    const meetClip = clipByName(doc, "脚步声_01");
    const meetEl = page.locator(`[data-id="${meetClip.id}"]`);
    await meetEl.click({ position: { x: 40, y: 28 } });
    const inH = meetEl.locator(".fade-handle.in");
    const outH = meetEl.locator(".fade-handle.out");
    await expect(inH).toHaveCount(1);
    await expect(outH).toHaveCount(1);
    const inBox = await inH.boundingBox();
    const outBox = await outH.boundingBox();
    assert.ok(
      inBox.x + inBox.width <= outBox.x + 0.5,
      `Meeting fade handles overlap! inRight=${inBox.x + inBox.width}, outLeft=${outBox.x}`,
    );
    const hitCheck = await page.evaluate(
      ({ ix, iy, ox, oy }) => ({
        inHit: document.elementFromPoint(ix, iy)?.className || "",
        outHit: document.elementFromPoint(ox, oy)?.className || "",
      }),
      {
        ix: inBox.x + inBox.width / 2,
        iy: inBox.y + inBox.height / 2,
        ox: outBox.x + outBox.width / 2,
        oy: outBox.y + outBox.height / 2,
      },
    );
    assert.ok(hitCheck.inHit.includes("fade-handle in"), `in handle occluded: ${hitCheck.inHit}`);
    assert.ok(hitCheck.outHit.includes("fade-handle out"), `out handle occluded: ${hitCheck.outHit}`);

    // 3. Zero deadzone: drag fadeIn handle right by 8px on a clip with 0 fade (开门特效)
    const sfxClip = clipByName(doc, "开门特效");
    const sfxEl = page.locator(`[data-id="${sfxClip.id}"]`);
    await sfxEl.click({ position: { x: 50, y: 28 } });
    const sfxIn = sfxEl.locator(".fade-handle.in");
    const initLeft = await sfxIn.evaluate((el) => parseFloat(el.style.left));
    const sfxHBox = await sfxIn.boundingBox();
    await page.mouse.move(sfxHBox.x + sfxHBox.width / 2, sfxHBox.y + sfxHBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sfxHBox.x + sfxHBox.width / 2 + 8, sfxHBox.y + sfxHBox.height / 2, { steps: 3 });
    const midLeft = await sfxIn.evaluate((el) => parseFloat(el.style.left));
    await page.mouse.move(sfxHBox.x + sfxHBox.width / 2, sfxHBox.y + sfxHBox.height / 2);
    await page.mouse.up();
    assert.ok(midLeft > initLeft + 1, `Deadzone detected! initLeft=${initLeft}, midLeft=${midLeft}`);

    // 4. Half-offscreen left clip: pan right ~1.2s so BGM (0..30s, fadeIn=3s) has left < 0 while fadeIn end is visible
    const bgmClip = clipByName(doc, "背景音乐");
    await page.locator(".panstrip input[type='range']").evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(el, String(Math.round(1.2 * 48000)));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForTimeout(80);
    const bgmEl = page.locator(`[data-id="${bgmClip.id}"]`);
    await expect(bgmEl.locator(".fade-handle.in")).toHaveCount(1);
    const bgmHandleBox = await bgmEl.locator(".fade-handle.in").boundingBox();
    const lanesBox = await page.locator(".lanes").boundingBox();
    assert.ok(
      bgmHandleBox.x >= lanesBox.x && bgmHandleBox.x < lanesBox.x + 200,
      "Half-offscreen BGM fade-in handle must be visible inside viewport",
    );
    await page.screenshot({ path: path.join(outDir, "03-b8-fade-handles-clean.png") });

    // Scroll back to 0
    await page.locator(".panstrip input[type='range']").evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(el, "0");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForTimeout(60);

    record("B8", "淡化柄 4 处毛刺全修（窄片段/相遇不压死/半离屏可见/无起拖死区）", {
      narrowClipWidth: Math.round(narrowBox.width),
      meetingGapPx: Number((outBox.x - (inBox.x + inBox.width)).toFixed(1)),
      hitCheck,
      deadzoneMovedFromTo: [initLeft, Number(midLeft.toFixed(2))],
      halfOffscreenHandleVisible: true,
    });
  }

  // =========================================================================
  // B3: Trim clip shorter than fadeIn+fadeOut -> auto-clamped, zero 400!
  // =========================================================================
  {
    const before400 = http400s.length;
    const foleyClip = clipByName(doc, "脚步声_01");
    const outTrim = page.locator(`[data-id="${foleyClip.id}"] .handle.out`);
    const tBox = await outTrim.boundingBox();
    // Drag left by ~110px (~1.76s -> clip becomes ~1.24s < 3.0s fade total)
    await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(tBox.x - 110, tBox.y + tBox.height / 2, { steps: 6 });
    await page.mouse.up();
    await waitRev(8);
    assert.equal(http400s.length, before400, "Trimming clip with fades must not return HTTP 400");
    doc = await readDoc();
    const trimmed = doc.clips.find((c) => c.id === foleyClip.id);
    const newDur = trimmed.sourceOut - trimmed.sourceIn;
    assert.ok(newDur < 2 * RATE, "Clip was shortened");
    assert.ok(
      trimmed.fadeIn + trimmed.fadeOut <= newDur,
      `Expected clamped fades <= ${newDur}, got ${trimmed.fadeIn}+${trimmed.fadeOut}`,
    );
    // Also verify backend rejects explicit fadeIn + fadeOut > clipDur
    const badFadeRes = await apiPost(`/api/projects/${pid}/ops`, {
      revision: doc.revision,
      ops: [{ type: "clip", id: trimmed.id, set: { fadeIn: newDur, fadeOut: newDur } }],
    });
    assert.equal(badFadeRes.status, 400, "Backend must reject explicit fadeIn + fadeOut > clipDur");

    // Undo trim
    await btn("撤销").click();
    await waitRev(9);
    doc = await readDoc();
    record("B3", "裁剪短于淡化时长自动夹紧不报 400 且前后端约束统一", {
      newDurSamples: newDur,
      clampedFadeIn: trimmed.fadeIn,
      clampedFadeOut: trimmed.fadeOut,
      explicitOverflowStatus: badFadeRes.status,
    });
  }

  // =========================================================================
  // B4: Ruler right-click "设为循环起点 (A)" uses min(length, A+4s), not length
  // =========================================================================
  {
    const rulerBox = await page.locator(".ruler").boundingBox();
    // Right-click around x=600 (~9.6s at 62.5px/s)
    await page.mouse.click(rulerBox.x + 600, rulerBox.y + 12, { button: "right" });
    await page.locator('[data-menu-id="ruler-loop-a"]').click();
    const readout = await page.locator(".loop-readout").innerText();
    // Should be around 00:09.xxx – 00:13.xxx (duration ~4s, NOT 00:44.000!)
    assert.ok(!readout.includes("00:44"), `Loop B erroneously jumped to end: ${readout}`);
    const [aStr, bStr] = readout.split("–").map((s) => s.trim());
    const toSec = (s) => {
      const [m, sec] = s.split(":");
      return Number(m) * 60 + Number(sec);
    };
    const spanSec = toSec(bStr) - toSec(aStr);
    assert.ok(Math.abs(spanSec - 4) < 0.25, `Expected ~4s loop span, got ${spanSec}s (${readout})`);
    // Clear loop
    await page.mouse.click(rulerBox.x + 100, rulerBox.y + 12, { button: "right" });
    await page.locator('[data-menu-id="ruler-loop-clear"]').click();

    // Check ruler-loop-a disabled when clicking >= length (fitAll first so end is onscreen)
    await btn("适配全片").click();
    await page.waitForTimeout(50);
    await page.mouse.click(rulerBox.x + rulerBox.width - 20, rulerBox.y + 12, { button: "right" });
    await expect(page.locator('[data-menu-id="ruler-loop-a"]')).toBeDisabled();
    await page.keyboard.press("Escape");
    // Restore default zoom (~63 px/s)
    for (let i = 0; i < 4; i++) {
      const tag = await page.locator(".scale-tag").innerText();
      if (tag === "63 px/s") break;
      await btn("放大").click();
    }
    record("B4", "标尺设循环起点 A 自动 4 秒区间且超片尾禁用", {
      readout,
      spanSec: Number(spanSec.toFixed(3)),
      disabledAtOrPastEnd: true,
    });
  }

  // =========================================================================
  // B5: Track header shortcuts M (mute) and Shift+S (solo) honestly aligned
  // =========================================================================
  {
    const muteTitle = await btn("对白 静音").getAttribute("title");
    const soloTitle = await btn("对白 独奏").getAttribute("title");
    assert.ok(muteTitle.includes("(M)"), muteTitle);
    assert.ok(soloTitle.includes("(Shift+S)"), soloTitle);

    const header = page.locator('[data-track-header="dialogue"]');
    await header.click({ button: "right" });
    await expect(page.locator('[data-menu-id="track-mute"] .ctx-key')).toHaveText("M");
    await expect(page.locator('[data-menu-id="track-solo"] .ctx-key')).toHaveText("Shift+S");
    await page.keyboard.press("Escape");

    // Select dialogue clip and test M and Shift+S
    const dlgClip = clipByName(doc, "对白主段");
    await page.locator(`[data-id="${dlgClip.id}"]`).click({ position: { x: 100, y: 28 } });
    await page.keyboard.press("m");
    await waitRev(10);
    doc = await readDoc();
    assert.equal(doc.tracks.find((t) => t.id === "dialogue").muted, true);
    await page.keyboard.press("m");
    await waitRev(11);
    doc = await readDoc();
    assert.equal(doc.tracks.find((t) => t.id === "dialogue").muted, false);

    await page.keyboard.press("Shift+S");
    await waitRev(12);
    doc = await readDoc();
    assert.equal(doc.tracks.find((t) => t.id === "dialogue").solo, true);
    await page.keyboard.press("Shift+S");
    await waitRev(13);
    doc = await readDoc();
    assert.equal(doc.tracks.find((t) => t.id === "dialogue").solo, false);

    record("B5", "轨头 M 静音与 Shift+S 独奏快捷键实装且与提示一致", {
      muteTitle,
      soloTitle,
      mToggledMute: true,
      shiftSToggledSolo: true,
    });
  }

  // =========================================================================
  // B6: Double-click track gain slider -> race-free 0 dB (1 op, 0 409) + non-linear
  // =========================================================================
  {
    // First set dialogue gain to -12 dB
    const setGainRes = await apiPost(`/api/projects/${pid}/ops`, {
      revision: doc.revision,
      ops: [{ type: "track", id: "dialogue", set: { gain: -12 } }],
    });
    assert.ok(setGainRes.ok);
    await waitRev(14);
    doc = await readDoc();

    const gainSlider = page.getByLabel("对白 音量");
    const sliderAtNeg12 = Number(await gainSlider.inputValue());
    // With non-linear scale [-96..-24]->[0..280], [-24..+12]->[280..950]: -12 dB is 280 + (12/36)*670 = 503
    assert.ok(sliderAtNeg12 > 450 && sliderAtNeg12 < 560, `Non-linear slider expected ~503 at -12dB, got ${sliderAtNeg12}`);

    const opsCalls = [];
    const onReq = (req) => {
      if (req.method() === "POST" && req.url().endsWith("/ops")) opsCalls.push(req.postDataJSON());
    };
    page.on("request", onReq);
    const before409 = http409s.length;

    const gBox = await gainSlider.boundingBox();
    await page.mouse.dblclick(gBox.x + gBox.width * 0.35, gBox.y + gBox.height / 2);
    await waitRev(15);
    await page.waitForTimeout(320); // Wait past click-1 debounce window to prove no second commit fires
    page.off("request", onReq);

    doc = await readDoc();
    assert.equal(doc.tracks.find((t) => t.id === "dialogue").gain, 0, "Double-click gain must reset to 0 dB");
    assert.equal(opsCalls.length, 1, `Expected 1 ops request on double-click, got ${opsCalls.length}`);
    assert.equal(http409s.length, before409, "Zero 409 conflicts on double-click reset");
    const sliderAtZero = Number(await gainSlider.inputValue());
    assert.ok(sliderAtZero > 700 && sliderAtZero < 750, `Non-linear slider expected ~727 at 0dB, got ${sliderAtZero}`);

    record("B6", "双击轨头增益滑杆无竞态精准归零 0 dB 且分段非线性刻度生效", {
      sliderAtNeg12,
      sliderAtZero,
      opsCallsOnDblClick: opsCalls.length,
      conflicts409: http409s.length - before409,
    });
  }

  // =========================================================================
  // B7 + Feature 4: Follow Playhead + Manual Pan Not Hijacked + Speed 1x/1.5x/2x + J/K/L + Adaptive Nudge + Zoom Slider
  // =========================================================================
  {
    const followBtn = btn("跟随播放头");
    await expect(followBtn).toHaveClass(/active/);
    await page.keyboard.press("f");
    await expect(followBtn).not.toHaveClass(/active/);
    await page.keyboard.press("f");
    await expect(followBtn).toHaveClass(/active/);

    // Seek to 0, start playback, then manually pan far ahead while playing
    await btn("回到开始").click();
    await page.keyboard.press("l"); // L starts playback!
    await expect(page.locator(".statusbar > span").first()).toHaveText(/播放|缓冲/, { timeout: 10000 });
    await page.waitForTimeout(180);

    // Manually pan via panstrip to ~25s
    const targetPan = 25 * RATE;
    await page.locator(".panstrip input[type='range']").evaluate((el, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(el, String(val));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, targetPan);
    await page.waitForTimeout(450);
    const panTextAfterPlay = await page.locator(".panstrip small").innerText();
    assert.ok(
      !panTextAfterPlay.startsWith("00:00"),
      `Playback hijacked manual pan back to start! panstrip=${panTextAfterPlay}`,
    );
    await page.screenshot({ path: path.join(outDir, "02-b7-follow-manual-pan.png") });

    // Test L cycles speed while playing: 1x -> 1.5x -> 2x
    await page.keyboard.press("l");
    await expect(page.locator(".rate-button")).toHaveText("1.5x");
    await page.keyboard.press("l");
    await expect(page.locator(".rate-button")).toHaveText("2x");
    // K pauses
    await page.keyboard.press("k");
    await expect(page.locator(".statusbar > span").first()).toHaveText("就绪", { timeout: 5000 });
    // Click rate button back to 1x
    await page.locator(".rate-button").click();
    await expect(page.locator(".rate-button")).toHaveText("1x");

    // Test J rewinds 2s
    const rulerBox = await page.locator(".ruler").boundingBox();
    await btn("回到开始").click();
    await page.keyboard.press("Shift+ArrowRight"); // +1s
    await page.keyboard.press("Shift+ArrowRight"); // +1s
    await page.keyboard.press("Shift+ArrowRight"); // +1s => 3s
    const posAt3s = Number(await page.locator("main.studio").getAttribute("data-pos"));
    assert.equal(posAt3s, 3 * RATE);
    await page.keyboard.press("j"); // -2s => 1s
    const posAfterJ = Number(await page.locator("main.studio").getAttribute("data-pos"));
    assert.equal(posAfterJ, 1 * RATE);

    // Test continuous logarithmic zoom slider (between 缩小 and 放大) + bi-directional sync + double-click reset
    const zoomSlider = page.getByLabel("时间轴缩放");
    await expect(zoomSlider).toBeVisible();
    const zOutBox = await btn("缩小").boundingBox();
    const zSliderBox = await zoomSlider.boundingBox();
    const zInBox = await btn("放大").boundingBox();
    assert.ok(
      zOutBox.x < zSliderBox.x && zSliderBox.x < zInBox.x,
      `Zoom slider must sit between 缩小 and 放大: out=${zOutBox.x}, slider=${zSliderBox.x}, in=${zInBox.x}`,
    );

    // Continuous intermediate value (875/1000 => ~609 samples/px, smooth non-discrete!)
    await zoomSlider.evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(el, "875");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const continuousScale = Number(await zoomSlider.getAttribute("data-scale"));
    assert.ok(
      continuousScale > 550 && continuousScale < 700,
      `Expected continuous log scale ~609 at 875, got ${continuousScale}`,
    );
    const continuousLabel = await page.locator(".scale-tag").innerText();

    // Sync with Ctrl+Wheel
    const lanesBox = await page.locator(".lanes").boundingBox();
    await page.mouse.move(lanesBox.x + 200, lanesBox.y + 80);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -120);
    await page.keyboard.up("Control");
    const scaleAfterWheel = Number(await zoomSlider.getAttribute("data-scale"));
    assert.ok(scaleAfterWheel < continuousScale, `Ctrl+Wheel zoom-in did not sync slider: ${scaleAfterWheel} vs ${continuousScale}`);

    // Double-click zoom slider resets to default 768 (63 px/s)
    await page.mouse.dblclick(zSliderBox.x + zSliderBox.width * 0.25, zSliderBox.y + zSliderBox.height / 2);
    await expect(page.locator(".scale-tag")).toHaveText("63 px/s");
    assert.equal(Number(await zoomSlider.getAttribute("data-scale")), 768);

    // Zoom all the way in (slider=1000 => scale=256 => adaptive step = 0.05s = 2400 samples)
    await zoomSlider.evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(el, "1000");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(page.locator(".scale-tag")).toHaveText("188 px/s");
    await page.keyboard.press("ArrowRight");
    const posAfterFine = Number(await page.locator("main.studio").getAttribute("data-pos"));
    assert.equal(posAfterFine - posAfterJ, 2400, "High-zoom ArrowRight must step 50ms (2400 samples)");

    // Test Alt+ArrowRight Nudge selected clip + 1-step Undo
    const sfx1 = clipByName(doc, "开门特效");
    const sfx1StartBefore = sfx1.start;
    await page.locator(`[data-id="${sfx1.id}"]`).click({ position: { x: 40, y: 24 } });
    await page.keyboard.press("Alt+ArrowRight");
    await waitRev(16);
    doc = await readDoc();
    assert.equal(doc.clips.find((c) => c.id === sfx1.id).start, sfx1StartBefore + 2400);
    await page.keyboard.press("Control+z");
    await waitRev(17);
    doc = await readDoc();
    assert.equal(doc.clips.find((c) => c.id === sfx1.id).start, sfx1StartBefore);

    // Restore default 63 px/s via double-click on zoom slider
    await page.mouse.dblclick(zSliderBox.x + zSliderBox.width / 2, zSliderBox.y + zSliderBox.height / 2);
    await expect(page.locator(".scale-tag")).toHaveText("63 px/s");

    record("B7+F4", "可控播放跟随、播放中手动滚屏不弹回、倍速/JKL、自适应微调与连续对数缩放滑轨", {
      panTextAfterPlay,
      speedCycleTested: "1x->1.5x->2x->1x",
      jRewindDelta: posAfterJ - posAt3s,
      fineArrowStep: posAfterFine - posAfterJ,
      altArrowNudgeDelta: 2400,
      continuousLogScaleAt875: continuousScale,
      continuousLabel,
      scaleAfterCtrlWheel: scaleAfterWheel,
      dblClickResetScale: 768,
    });
  }

  // =========================================================================
  // B9: External delete of inspected clip & gap target track
  // =========================================================================
  {
    const sfx2 = clipByName(doc, "关门特效");
    await page.locator(`[data-id="${sfx2.id}"]`).dblclick();
    const dlg = page.getByRole("dialog", { name: "片段属性" });
    await expect(dlg).toBeVisible();
    // Delete clip externally while inspect dialog is open
    const delRes = await apiPost(`/api/projects/${pid}/ops`, {
      revision: doc.revision,
      ops: [{ type: "delete", id: sfx2.id }],
    });
    assert.ok(delRes.ok);
    await waitRev(18);
    await expect(dlg).toContainText("该片段已在最新工程版本中被删除");
    await page.screenshot({ path: path.join(outDir, "04-b9-external-delete-notice.png") });
    await dlg.getByRole("button", { name: "关闭" }).last().click();
    await expect(dlg).toHaveCount(0);

    // Undo delete so 关门特效 returns
    await btn("撤销").click();
    await waitRev(19);
    doc = await readDoc();

    // Now open Insert Gap targeting temp_track, then delete temp_track externally
    const tempLane = page.locator('[data-track="temp_track"]');
    await tempLane.scrollIntoViewIfNeeded();
    const tlBox = await tempLane.boundingBox();
    await page.mouse.click(tlBox.x + 120, tlBox.y + 20, { button: "right" });
    await page.locator('[data-menu-id="lane-insert-gap"]').click();
    const gapDlg = page.getByRole("dialog", { name: "插入空白" });
    await expect(gapDlg).toBeVisible();
    await expect(gapDlg.getByLabel("插入空白目标音轨")).toHaveValue("temp_track");

    const delTrackRes = await apiPost(`/api/projects/${pid}/ops`, {
      revision: doc.revision,
      ops: [{ type: "track.delete", id: "temp_track" }],
    });
    assert.ok(delTrackRes.ok);
    await waitRev(20);
    await expect(gapDlg).toContainText("已自动回退至");
    await expect(gapDlg.getByLabel("插入空白目标音轨")).toHaveValue("dialogue");
    await page.keyboard.press("Escape");
    await expect(gapDlg).toHaveCount(0);
    doc = await readDoc();

    record("B9", "外部删除在编片段/目标音轨时弹窗清晰提示并安全回退", {
      deletedClipPromptShown: true,
      deletedTrackAutoFallback: "dialogue",
    });
  }

  // =========================================================================
  // B10: Short viewport context menu scrollable + submenu diagonal hover-intent
  // =========================================================================
  {
    await page.setViewportSize({ width: 1440, height: 390 });
    await page.waitForTimeout(100);
    const dlgClip = clipByName(doc, "对白主段");
    const cBox = await page.locator(`[data-id="${dlgClip.id}"]`).boundingBox();
    await page.mouse.click(cBox.x + 120, cBox.y + 20, { button: "right" });
    const ctxMenu = page.locator(".ctx-menu").first();
    await expect(ctxMenu).toBeVisible();
    const menuMetrics = await ctxMenu.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        bottom: r.bottom,
        overflowY: cs.overflowY,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      };
    });
    assert.ok(menuMetrics.bottom <= 390.5, `Menu clipped outside 390px viewport: bottom=${menuMetrics.bottom}`);
    assert.equal(menuMetrics.overflowY, "auto");
    await page.screenshot({ path: path.join(outDir, "05-b10-short-viewport-menu.png") });
    await page.keyboard.press("Escape");

    // Restore 1440x760 and test submenu diagonal hover-intent
    await page.setViewportSize({ width: 1440, height: 760 });
    await page.waitForTimeout(100);
    const cBox2 = await page.locator(`[data-id="${dlgClip.id}"]`).boundingBox();
    await page.mouse.click(cBox2.x + 120, cBox2.y + 20, { button: "right" });
    const moveTrackItem = page.locator('[data-menu-id="clip-move-track"]');
    const mBox = await moveTrackItem.boundingBox();
    await page.mouse.move(mBox.x + 40, mBox.y + mBox.height / 2);
    const subMenu = page.locator(".ctx-submenu");
    await expect(subMenu).toBeVisible();
    const sBox = await subMenu.boundingBox();
    // Move diagonally across the row below move-track into submenu quickly (<100ms)
    await page.mouse.move(mBox.x + mBox.width - 15, mBox.y + mBox.height + 16);
    await page.mouse.move(sBox.x + 30, sBox.y + 40);
    await page.waitForTimeout(200);
    await expect(subMenu).toBeVisible();
    await page.keyboard.press("Escape");

    record("B10", "矮视口右键菜单可滚动不截断且子菜单斜向移动容错生效", {
      menuMetrics,
      diagonalSubmenuStayedOpen: true,
    });
  }

  // =========================================================================
  // B11: Narrow viewports (1440/1280/680/626/580/390) 0px overflow & shortcut hidden & 580px single row
  // =========================================================================
  {
    const vpResults = {};
    for (const [w, h] of [
      [1440, 760],
      [1280, 720],
      [680, 740],
      [626, 740],
      [580, 740],
      [390, 844],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(100);
      const m = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const sc = document.querySelector(".statusbar .shortcut-bar");
        const scDisplay = sc ? getComputedStyle(sc).display : "none";
        const tb = document.querySelector(".timeline-tools");
        const tbRect = tb.getBoundingClientRect();
        return { overflow, scDisplay, toolbarHeight: Math.round(tbRect.height) };
      });
      assert.ok(m.overflow <= 0, `Horizontal overflow ${m.overflow}px at ${w}x${h}`);
      if (w <= 760) {
        assert.equal(m.scDisplay, "none", `.shortcut-bar still visible at ${w}px!`);
      }
      if (w === 680 || w === 626 || w === 580) {
        assert.ok(
          m.toolbarHeight <= 40,
          `${w}px toolbar wrapped onto 2 rows! height=${m.toolbarHeight}`,
        );
      }
      if (w === 580) {
        await page.screenshot({ path: path.join(outDir, "06-b11-viewport-580x740.png") });
      }
      if (w === 680) {
        await page.screenshot({ path: path.join(outDir, "07-b11-viewport-680x740.png") });
      }
      vpResults[`${w}x${h}`] = m;
    }
    await page.setViewportSize({ width: 1440, height: 760 });
    await page.waitForTimeout(100);
    record("B11", "全视口 0px 溢出、窄屏底栏快捷键隐藏、580px 工具栏整洁单行", vpResults);
  }

  // =========================================================================
  // B12: Short < 10s asset duration shows 0.8s & panstrip disabled at fitAll
  // =========================================================================
  {
    await btn("素材库").click();
    await expect(page.locator(`[data-asset-id="${shortAsset.id}"]`)).toContainText("0.8s");
    await btn("素材库").click();

    await btn("适配全片").click();
    await page.waitForTimeout(60);
    await expect(page.locator(".panstrip input[type='range']")).toBeDisabled();

    // Restore 63 px/s via double-click reset on zoom slider
    const zsBox12 = await page.getByLabel("时间轴缩放").boundingBox();
    await page.mouse.dblclick(zsBox12.x + zsBox12.width / 2, zsBox12.y + zsBox12.height / 2);
    await expect(page.locator(".panstrip input[type='range']")).toBeEnabled();
    record("B12", "短于 10s 素材显示 1 位小数且适配全片时导航滑杆禁用", {
      shortAssetDisplay: "0.8s",
      panstripDisabledAtFitAll: true,
    });
  }

  // =========================================================================
  // B13: 4 consistency fixes
  // =========================================================================
  {
    // 1. Focus restored after modal opened from context menu
    const sfx1 = clipByName(doc, "开门特效");
    const sfx1El = page.locator(`[data-id="${sfx1.id}"]`);
    await sfx1El.click({ button: "right", position: { x: 40, y: 24 } });
    await page.locator('[data-menu-id="clip-inspect"]').click();
    await expect(page.getByRole("dialog", { name: "片段属性" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "片段属性" })).toHaveCount(0);
    const focusedId = await page.evaluate(() => document.activeElement?.getAttribute("data-id"));
    assert.equal(focusedId, sfx1.id, "Focus must return to clip, not BODY");

    // 2. Right-click beyond timeline end passes raw clickSample to insert-gap dialog
    await btn("适配全片").click();
    await page.waitForTimeout(60);
    const sfxLane = page.locator('[data-track="sfx"]');
    const sfxLaneBox = await sfxLane.boundingBox();
    // Click near the far right of the lane (beyond 44s end!)
    await page.mouse.click(sfxLaneBox.x + sfxLaneBox.width - 25, sfxLaneBox.y + 24, { button: "right" });
    await page.locator('[data-menu-id="lane-insert-gap"]').click();
    const gapDlg = page.getByRole("dialog", { name: "插入空白" });
    const gapText = await gapDlg.innerText();
    // Total project duration is 44.000s; clicking far right should show > 00:44.000 (not clamped to 00:44.000!)
    assert.ok(!gapText.includes("00:44.000"), `Insert-gap position was clamped to end! text=${gapText}`);
    await page.keyboard.press("Escape");

    // Return playhead to 00:00 and restore 63 px/s via double-click reset on zoom slider
    await btn("回到开始").click();
    const zsBox13 = await page.getByLabel("时间轴缩放").boundingBox();
    await page.mouse.dblclick(zsBox13.x + zsBox13.width / 2, zsBox13.y + zsBox13.height / 2);
    await page.waitForTimeout(60);

    // 3. Multi-select clip context menu enables "移动到音轨" (batch atomic)
    const foley1 = clipByName(doc, "脚步声_01");
    const foley2 = clipByName(doc, "脚步声_02");
    await page.locator(`[data-id="${foley1.id}"]`).click({ position: { x: 40, y: 24 } });
    await page.locator(`[data-id="${foley2.id}"]`).click({ modifiers: ["Control"], position: { x: 40, y: 24 } });
    await page.locator(`[data-id="${foley1.id}"]`).click({ button: "right", position: { x: 40, y: 24 } });
    const moveMenu = page.locator('[data-menu-id="clip-move-track"]');
    await expect(moveMenu).toBeEnabled();
    await moveMenu.hover();
    await page.locator('[data-menu-id="move-to-ambience"]').click();
    await waitRev(21);
    doc = await readDoc();
    assert.equal(doc.clips.find((c) => c.id === foley1.id).track, "ambience");
    assert.equal(doc.clips.find((c) => c.id === foley2.id).track, "ambience");
    await btn("撤销").click();
    await waitRev(22);
    doc = await readDoc();

    // 4. Toolbar insert-gap tooltip mentions both scopes
    const gapBtnTitle = await page.locator(".gap-tool").getAttribute("title");
    assert.ok(gapBtnTitle.includes("全部音轨") && gapBtnTitle.includes("指定音轨"), gapBtnTitle);

    record("B13", "四处轻量一致性修复全部生效", {
      focusRestoredClipId: focusedId,
      unclampedBeyondEndGap: true,
      batchMoveTrackAtomic: true,
      gapBtnTitle,
    });
  }

  // =========================================================================
  // Feature 1: Ripple Delete & Close Gap (single-track, all-track, Shift+Del, Undo, CLI)
  // =========================================================================
  {
    const foley1 = clipByName(doc, "脚步声_01"); // 1..4s (dur 3s)
    const narrow = clipByName(doc, "极短气口"); // 6..6.55s
    const foley2 = clipByName(doc, "脚步声_02"); // 10..12s
    const sfx2 = clipByName(doc, "关门特效"); // 8..10s on sfx

    // 1. Single-track ripple delete via right-click (select only foley1 first)
    await page.locator(`[data-id="${foley1.id}"]`).click({ position: { x: 40, y: 24 } });
    await page.locator(`[data-id="${foley1.id}"]`).click({ button: "right", position: { x: 40, y: 24 } });
    await page.locator('[data-menu-id="clip-ripple-delete-track"]').click();
    await waitRev(23);
    doc = await readDoc();
    assert.equal(doc.clips.find((c) => c.id === foley1.id), undefined);
    assert.equal(doc.clips.find((c) => c.id === narrow.id).start, narrow.start - 3 * RATE);
    assert.equal(doc.clips.find((c) => c.id === foley2.id).start, foley2.start - 3 * RATE);
    assert.equal(doc.clips.find((c) => c.id === sfx2.id).start, sfx2.start, "Other track untouched");
    // 1-step Undo
    await btn("撤销").click();
    await waitRev(24);
    doc = await readDoc();
    assert.equal(doc.clips.find((c) => c.id === foley2.id).start, foley2.start);

    // 2. Shift+Delete shortcut executes ripple delete
    await page.locator(`[data-id="${foley1.id}"]`).click({ position: { x: 40, y: 24 } });
    await page.keyboard.press("Shift+Delete");
    await waitRev(25);
    doc = await readDoc();
    assert.equal(doc.clips.find((c) => c.id === foley2.id).start, foley2.start - 3 * RATE);
    await page.keyboard.press("Control+z");
    await waitRev(26);
    doc = await readDoc();

    // 3. All-track ripple delete via right-click
    await page.locator(`[data-id="${foley1.id}"]`).click({ button: "right", position: { x: 40, y: 24 } });
    await page.locator('[data-menu-id="clip-ripple-delete-all"]').click();
    await waitRev(27);
    doc = await readDoc();
    assert.equal(doc.clips.find((c) => c.id === foley2.id).start, foley2.start - 3 * RATE);
    assert.equal(doc.clips.find((c) => c.id === sfx2.id).start, sfx2.start - 3 * RATE, "All-track ripple shifts other tracks");
    await btn("撤销").click();
    await waitRev(28);
    doc = await readDoc();

    // 4. Close gap (single-track) on foley between 4s and 6s (click at 5s => 312px)
    const foleyLane = page.locator('[data-track="foley"]');
    const fBox = await foleyLane.boundingBox();
    await page.mouse.click(fBox.x + 312, fBox.y + 24, { button: "right" });
    await expect(page.locator('[data-menu-id="lane-close-gap-track"]')).toBeEnabled();
    await page.screenshot({ path: path.join(outDir, "08-feat1-ripple-and-close-gap.png") });
    await page.locator('[data-menu-id="lane-close-gap-track"]').click();
    await waitRev(29);
    doc = await readDoc();
    // Gap was [4s, 6s] = 2s, so narrow moves from 6s -> 4s, foley2 moves 10s -> 8s
    assert.equal(doc.clips.find((c) => c.id === narrow.id).start, 4 * RATE);
    assert.equal(doc.clips.find((c) => c.id === foley2.id).start, 8 * RATE);
    assert.equal(doc.clips.find((c) => c.id === sfx2.id).start, sfx2.start);
    await btn("撤销").click();
    await waitRev(30);
    doc = await readDoc();

    // 5. CLI ripple-delete & close-gap & error on non-gap
    const cliSkills = cli("skills");
    assert.ok(cliSkills.editTypes.includes("ripple-delete"));
    assert.ok(cliSkills.editTypes.includes("close-gap"));
    const cgRes = cli("close-gap", pid, "--at", "5", "--track", "foley", "--revision", doc.revision);
    assert.equal(cgRes.document.clips.find((c) => c.id === narrow.id).start, 4 * RATE);
    const badCg = cliExpectFail("close-gap", pid, "--at", "1.5", "--track", "foley", "--revision", cgRes.revision);
    assert.equal(badCg.status, 1);
    const rdRes = cli("ripple-delete", pid, foley1.id, "--track", "foley", "--revision", cgRes.revision);
    assert.equal(rdRes.document.clips.find((c) => c.id === narrow.id).start, 1 * RATE);
    // Undo the two CLI ops
    const u1 = cli("undo", pid, "--revision", rdRes.revision);
    const u2 = cli("undo", pid, "--revision", u1.revision);
    await waitRev(u2.revision);
    doc = await readDoc();

    record("Feature-1", "波纹删除（单轨/全轨/Shift+Del）与合拢空白（UI+CLI）及一步撤销", {
      singleTrackRippleOk: true,
      shiftDeleteRippleOk: true,
      allTrackRippleOk: true,
      closeGapSingleTrackOk: true,
      cliRippleAndCloseGapOk: true,
    });
  }

  // =========================================================================
  // Feature 2: Cross-track Multi-select (Ctrl+Click + Marquee) & Group Move + Undo
  // =========================================================================
  {
    const foley1 = clipByName(doc, "脚步声_01"); // track foley, start 1s
    const sfx1 = clipByName(doc, "开门特效"); // track sfx, start 2s

    // 1. Ctrl+Click across two different tracks
    await page.locator(`[data-id="${foley1.id}"]`).click({ position: { x: 40, y: 24 } });
    await page.locator(`[data-id="${sfx1.id}"]`).click({ modifiers: ["Control"], position: { x: 40, y: 24 } });
    await expect(page.locator(".clip.chosen")).toHaveCount(2);

    // 2. Cross-track marquee selection across foley & sfx
    const foley1Box = await page.locator(`[data-id="${foley1.id}"]`).boundingBox();
    const sfx1Box = await page.locator(`[data-id="${sfx1.id}"]`).boundingBox();
    // Clear selection first by clicking empty ambience lane
    const ambBox = await page.locator('[data-track="ambience"]').boundingBox();
    await page.mouse.click(ambBox.x + 20, ambBox.y + 20);
    await expect(page.locator(".clip.chosen")).toHaveCount(0);

    // Drag marquee starting in empty space on foley left of foley1 down into sfx covering sfx1
    await page.mouse.move(foley1Box.x - 20, foley1Box.y + 10);
    await page.mouse.down();
    await page.mouse.move(sfx1Box.x + 60, sfx1Box.y + sfx1Box.height - 8, { steps: 8 });
    await expect(page.locator(".marquee-rect")).toBeVisible();
    await expect(page.locator(".clip.chosen")).toHaveCount(2);
    await page.screenshot({ path: path.join(outDir, "09-feat2-cross-track-marquee.png") });
    await page.mouse.up();
    await expect(page.locator(".clip.chosen")).toHaveCount(2);

    // 3. Drag the cross-track group right -> atomic clips.move preserving relative offset
    const beforeF = foley1.start;
    const beforeS = sfx1.start;
    const revBefore = doc.revision;
    await page.mouse.move(foley1Box.x + 50, foley1Box.y + 24);
    await page.mouse.down();
    await page.mouse.move(foley1Box.x + 115, foley1Box.y + 24, { steps: 6 });
    await page.mouse.up();
    await waitRev(revBefore + 1);
    doc = await readDoc();
    const afterF = doc.clips.find((c) => c.id === foley1.id).start;
    const afterS = doc.clips.find((c) => c.id === sfx1.id).start;
    const delta = afterF - beforeF;
    assert.ok(delta > 0, `Expected positive group move delta, got ${delta}`);
    assert.equal(afterS - beforeS, delta, "Cross-track group move must preserve exact relative offset!");

    // 4. 1-step Undo restores BOTH tracks
    await btn("撤销").click();
    await waitRev(revBefore + 2);
    doc = await readDoc();
    assert.equal(doc.clips.find((c) => c.id === foley1.id).start, beforeF);
    assert.equal(doc.clips.find((c) => c.id === sfx1.id).start, beforeS);

    record("Feature-2", "跨轨 Ctrl+点选、跨轨拉框多选、整组同步拖动与一步撤销", {
      crossTrackMarqueeCount: 2,
      groupMoveDeltaSamples: delta,
      preservedRelativeOffset: true,
      singleStepUndoRestoredBothTracks: true,
    });
  }

  // =========================================================================
  // Feature 3: Snap Guides & Alignment Target Tooltip
  // =========================================================================
  {
    const sfx2 = clipByName(doc, "关门特效"); // start 8s (500px), foley2 starts at 10s (625px)
    const sfx2El = page.locator(`[data-id="${sfx2.id}"]`);
    const sBox = await sfx2El.boundingBox();
    // Drag sfx2 right by ~125px so its start approaches 10s (脚步声_02 起点!)
    await page.mouse.move(sBox.x + 40, sBox.y + 24);
    await page.mouse.down();
    await page.mouse.move(sBox.x + 40 + 124, sBox.y + 24, { steps: 10 });

    const snapGuide = page.locator(".snap-guide");
    await expect(snapGuide).toBeVisible();
    const snapMeta = await snapGuide.evaluate((el) => ({
      kind: el.getAttribute("data-snap-kind"),
      sample: el.getAttribute("data-snap-sample"),
      label: el.getAttribute("data-snap-label"),
    }));
    const tooltipText = await page.locator(".drag-tooltip").innerText();
    assert.ok(tooltipText.includes("吸附"), `Tooltip missing snap target: ${tooltipText}`);
    assert.equal(snapMeta.kind, "clip-start", `Expected clip-start snap, got ${JSON.stringify(snapMeta)}`);
    assert.ok(snapMeta.label.includes("脚步声_02"), `Expected snap to 脚步声_02, got ${snapMeta.label}`);
    await page.screenshot({ path: path.join(outDir, "10-feat3-snap-guide-tooltip.png") });

    // Cancel drag back to origin so we leave project tidy
    await page.mouse.move(sBox.x + 40, sBox.y + 24);
    await page.mouse.up();

    record("Feature-3", "拖动片段触发贯穿垂直吸附参考线与对齐目标浮动提示", {
      snapMeta,
      tooltipText,
    });
  }

  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

  const summary = {
    projectId: pid,
    baseUrl,
    totalChecks: results.length,
    allPassed: results.every((r) => r.passed),
    pageErrors,
    http409s,
    results,
  };
  await fs.writeFile(
    path.join(outDir, "results.json"),
    JSON.stringify(summary, null, 2),
    "utf8",
  );
  console.log("\nALL ROUND-2 CHECKS PASSED:", results.length);
} finally {
  await browser.close();
}
