// Real browser gestures and dialogs drive all edits and renders. HTTP GET only observes persisted results.
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import net from "node:net";
const root = process.cwd(),
  py = path.join(root, ".venv", "Scripts", "python.exe");
const f = JSON.parse(
  execFileSync(py, ["tests/fixtures.py"], { encoding: "utf8" }),
);
const evidence = path.join(root, "test-results", "evidence");
await fs.mkdir(evidence, { recursive: true });
const out = path.join(root, "test-results");
await fs.mkdir(out, { recursive: true });
const result = {
  date: new Date().toISOString(),
  steps: [],
  exports: {},
  errors: [],
};
const base = "http://127.0.0.1:17861";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();
const btn = (p, n) => p.getByRole("button", { name: n, exact: true });
const dlg = (p) => p.getByRole("dialog");
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function doc(p = page) {
  const id = await p.evaluate(() => localStorage.getItem("studio-project"));
  return (await fetch(base + "/api/projects/" + id)).json();
}
function step(s) {
  result.steps.push(s);
  console.log(s);
}
function watch(p) {
  p.on("pageerror", (err) => result.errors.push(err.message));
}
watch(page);
async function newProject(name) {
  await page.locator(".project-btn").click();
  await page.getByLabel("新工程名").fill(name);
  await btn(page, "新建").click();
  await expect(page.locator(".project-btn")).toHaveText(name);
}
async function refImport(media, baseDir = "") {
  await btn(page, "导入素材").click();
  await page.getByLabel("素材路径").fill(media);
  if (baseDir) await page.getByLabel("基准目录（可选）").fill(baseDir);
  await btn(page, "引用素材").click();
  await expect(dlg(page)).toHaveCount(0);
}
async function upload(media) {
  await btn(page, "导入素材").click();
  await page.locator("input[type=file]").setInputFiles(media);
  await expect(dlg(page)).toHaveCount(0);
}
async function add(name, track, start = 0, si = 0, so = "") {
  await btn(page, "添加 " + name)
    .first()
    .click();
  await page.getByLabel("目标轨道").selectOption(track);
  await page.getByLabel("成片位置（秒）").fill(String(start));
  await page.getByLabel("素材入点（秒）").fill(String(si));
  if (so !== "") await page.getByLabel("素材出点（秒）").fill(String(so));
  await btn(page, "添加片段").click();
  await expect(dlg(page)).toHaveCount(0);
}
async function rev(p, expected) {
  await expect(p.locator(".sync em")).toHaveText("r" + expected);
}
async function exportUI(format, stem) {
  await btn(page, "导出").click();
  await dlg(page)
    .locator(".formats button")
    .filter({ has: page.getByText(format, { exact: true }) })
    .click();
  await btn(page, "开始导出").click();
  const link = dlg(page).locator(".render-result a");
  await expect(link).toBeVisible({ timeout: 120000 });
  const download = page.waitForEvent("download");
  await link.click();
  const d = await download;
  const file = path.join(out, stem + path.extname(d.suggestedFilename()));
  await d.saveAs(file);
  result.exports[stem] = file;
  await btn(page, "关闭").click();
}
async function inspector(p, track) {
  await p
    .locator('[data-track="' + track + '"] .clip')
    .first()
    .dblclick();
  await expect(dlg(p)).toBeVisible();
}
async function range(a, b) {
  await btn(page, "选区").click();
  await page.getByLabel("循环入点（秒）").fill(String(a));
  await page.getByLabel("循环出点（秒）").fill(String(b));
  await btn(page, "设置循环").click();
}
try {
  await page.goto(base);
  await expect(page.locator(".sync")).toContainText("已同步");
  await expect(page.locator("canvas").first()).toBeVisible();
  assert.equal(await page.locator("video,.monitor,.assistant").count(), 0);
  await page.screenshot({ path: path.join(evidence, "studio.png") });
  step("纯音频示例已显示时间轴与预计算波形");
  await newProject("雨夜开场 · 验收 " + new Date().toLocaleTimeString("en-GB"));
  result.realId = (await doc()).id;
  await refImport(f.raw, f.root);
  await add(f.raw, "dialogue", f.start, f.sourceIn, f.sourceOut);
  await refImport(f.env);
  await add(path.basename(f.env), "ambience", 0, 0, 9);
  await page.waitForFunction(
    () => document.querySelectorAll("canvas").length >= 2,
  );
  const before = await doc();
  const c = before.clips.find((c) => c.track === "dialogue");
  result.rawBytes = before.assets[c.asset].size;
  const box = await page.locator('[data-id="' + c.id + '"]').boundingBox();
  await page.mouse.move(box.x + 40, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 70, box.y + 20, { steps: 8 });
  await page.mouse.up();
  await rev(page, before.revision + 1);
  const moved = await doc();
  const m = moved.clips.find((q) => q.id === c.id);
  assert.ok(m.start > c.start);
  assert.equal(c.sourceIn, m.sourceIn);
  result.manual = {
    from: c.start,
    to: m.start,
    revision: moved.revision,
    sourceIn: c.sourceIn,
    sourceOut: c.sourceOut,
  };
  step("中文相对路径引用原 WAV 和环境 FLAC；拖动保留源入点与源出点");
  const second = await context.newPage();
  watch(second);
  await second.goto(base);
  await rev(second, moved.revision);
  await inspector(second, "dialogue");
  await second.getByLabel("片段增益（dB）").fill("-2");
  const receipts = [];
  const cli = (...args) => {
    const r = spawnSync(py, ["scripts/studio.py", ...args.map(String)], {
      encoding: "utf8",
    });
    const json = JSON.parse(r.stdout);
    receipts.push({
      args,
      exit: r.status,
      response: json.document
        ? { ok: json.ok, revision: json.revision, ops: json.ops }
        : json.tracks
          ? {
              id: json.id,
              revision: json.revision,
              tracks: json.tracks.map((t) => t.id),
              clips: json.clips.map((c) => c.id),
            }
          : json,
    });
    return json;
  };
  const initial = cli("read", moved.id);
  const ambience = initial.clips.find((q) => q.track === "ambience");
  const shifted = cli(
    "move",
    moved.id,
    ambience.id,
    "--at",
    "0.25",
    "--revision",
    initial.revision,
  );
  assert.equal(shifted.ok, true);
  await rev(page, shifted.revision);
  const reduced = cli(
    "gain",
    moved.id,
    "ambience",
    "--delta",
    -6,
    "--revision",
    shifted.revision,
  );
  assert.equal(reduced.ok, true);
  await rev(second, reduced.revision);
  const stale = cli(
    "move",
    moved.id,
    c.id,
    "--at",
    0,
    "--revision",
    initial.revision,
  );
  assert.equal(stale.status, 409);
  assert.equal(stale.currentRevision, reduced.revision);
  const modelPort = await new Promise((resolve) => {
    const sock = net.connect(17862, "127.0.0.1");
    sock.on("connect", () => {
      sock.end();
      resolve(true);
    });
    sock.on("error", () => resolve(false));
  });
  assert.equal(modelPort, false);
  const render = cli(
    "render",
    moved.id,
    "wav",
    "--revision",
    reduced.revision,
    "--wait",
  );
  assert.equal(render.state, "done");
  await fs.access(render.file);
  result.cli = receipts;
  await fs.writeFile(
    path.join(evidence, "external-agent.json"),
    JSON.stringify(
      { dedicatedChatPortListening: modelPort, receipts },
      null,
      2,
    ),
  );
  const ai = await doc();
  assert.equal(ai.tracks.find((t) => t.id === "ambience").gain, -6);
  assert.equal(ai.clips.find((q) => q.id === c.id).start, m.start);
  await btn(second, "应用修改").click();
  await expect(second.getByRole("alert")).toContainText("版本冲突");
  assert.equal((await doc()).revision, ai.revision);
  result.conflict = { stale: moved.revision, current: ai.revision };
  await second.screenshot({
    path: path.join(evidence, "revision-conflict.png"),
  });
  await btn(second, "关闭").click();
  await btn(page, "撤销").click();
  await rev(second, ai.revision + 1);
  assert.equal((await doc()).tracks.find((t) => t.id === "ambience").gain, 0);
  await btn(second, "重做").click();
  await rev(page, ai.revision + 2);
  assert.equal((await doc()).tracks.find((t) => t.id === "ambience").gain, -6);
  await page.reload();
  await rev(page, ai.revision + 2);
  assert.equal((await doc()).clips.find((q) => q.id === c.id).start, m.start);
  await second.close();
  step(
    "外部 CLI 移动环境片段并降低 6 dB；两个窗口同步，过期 CLI 和手势均返回 409，撤销/重做与刷新通过",
  );
  await inspector(page, "dialogue");
  await page.getByLabel("淡出（秒）").fill("0.12");
  await btn(page, "应用修改").click();
  await expect(dlg(page)).toHaveCount(0);
  await inspector(page, "dialogue");
  await btn(page, "识别人声").click();
  await expect(page.getByLabel("识别结果")).toBeVisible({ timeout: 120000 });
  result.speech = await page.getByLabel("识别结果").inputValue();
  await btn(page, "关闭").click();
  const sentenceEnd = (m.start + c.sourceOut - c.sourceIn) / 48000;
  const a = Number((sentenceEnd - 1.1).toFixed(3)),
    b = Number((sentenceEnd + 0.1).toFixed(3));
  await range(a, b);
  await btn(page, "播放").click();
  await expect(page.locator(".statusbar")).toContainText("播放", {
    timeout: 30000,
  });
  const positions = [];
  for (let i = 0; i < 18; i++) {
    positions.push(
      Number(await page.locator(".studio").getAttribute("data-pos")),
    );
    await delay(150);
  }
  assert.ok(positions.some((v, i) => i > 0 && v < positions[i - 1] - 10000));
  result.loop = {
    a,
    b,
    min: Math.min(...positions) / 48000,
    max: Math.max(...positions) / 48000,
  };
  await page.getByTitle("切换选中片段原声与混音").click();
  await expect(page.locator(".listen")).toHaveText("片段原声");
  await expect(page.locator(".statusbar")).toContainText("播放");
  await delay(300);
  await btn(page, "暂停").click();
  await page.getByTitle("切换选中片段原声与混音").click();
  await page.screenshot({
    path: path.join(evidence, "recording-timeline.png"),
  });
  step("真实句尾选区循环回绕、切换原声/混音、Whisper 识别与淡化通过");
  await exportUI("WAV", "recording-mix");
  await exportUI("MP3", "recording-mp3");
  await exportUI("独立音轨", "recording-stems");
  await exportUI("OTIO", "recording-edit");
  await exportUI("版权清单", "recording-rights");
  await page.locator(".project-btn").click();
  const save = page.waitForEvent("download");
  await page.getByText("保存 timeline.json 副本").click();
  const d = await save;
  const backup = path.join(out, "timeline.json");
  await d.saveAs(backup);
  await page.getByLabel("从文件恢复工程").fill(backup);
  await btn(page, "打开工程文件").click();
  await expect(dlg(page)).toHaveCount(0);
  const restored = await doc();
  assert.equal(restored.clips.find((q) => q.id === c.id).start, m.start);
  assert.equal(restored.tracks.find((q) => q.id === "ambience").gain, -6);
  result.restoredId = restored.id;
  result.realSamples = Math.max(
    ...restored.clips.map((c) => c.start + c.sourceOut - c.sourceIn),
  );
  step("导出 WAV、MP3、独立分轨、OTIO、版权清单并从保存的 timeline.json 恢复");
  await newProject(
    "容器音流导入 · 验收 " + new Date().toLocaleTimeString("en-GB"),
  );
  await upload(f.video);
  await add(path.basename(f.video), "dialogue", 0.5, 0.5, 5.5);
  await upload(f.mp3);
  await btn(page, "播放").click();
  await expect(page.locator(".statusbar")).toContainText("播放");
  await btn(page, "暂停").click();
  await btn(page, "前进一秒").click();
  await btn(page, "后退一秒").click();
  step("文件选择器导入 MP3 和带声音的容器，时间轴只播放音频");
  await btn(page, "找音效").click();
  await dlg(page).locator("select").selectOption("本地");
  await dlg(page).getByPlaceholder("雨声、玻璃、rain…").fill("玻璃");
  await btn(page, "搜索").click();
  await expect(dlg(page).locator("article")).toHaveCount(1);
  await dlg(page).locator("select").selectOption("Freesound");
  await btn(page, "搜索").click();
  await expect(dlg(page).getByRole("alert")).toContainText("Freesound");
  await dlg(page).locator("select").selectOption("Openverse");
  await dlg(page).getByPlaceholder("雨声、玻璃、rain…").fill("rain");
  await btn(page, "搜索").click();
  const state = await Promise.race([
    dlg(page)
      .locator("article")
      .first()
      .waitFor({ timeout: 40000 })
      .then(() => "ok"),
    dlg(page)
      .getByRole("alert")
      .waitFor({ timeout: 40000 })
      .then(() => "error"),
  ]);
  if (state === "ok") {
    const article = dlg(page).locator("article").first();
    result.openverse = await article.innerText();
    await article.getByRole("button").first().click();
    const acquired = await Promise.race([
      dlg(page)
        .waitFor({ state: "hidden", timeout: 60000 })
        .then(() => true),
      dlg(page)
        .getByRole("alert")
        .waitFor({ timeout: 60000 })
        .then(() => false),
    ]);
    if (acquired) {
      await btn(page, "素材信息").click();
      result.acquired = await dlg(page).innerText();
    } else {
      result.downloadError = await dlg(page).getByRole("alert").innerText();
    }
    await btn(page, "关闭").click();
  } else {
    result.openverse = await dlg(page).getByRole("alert").innerText();
    await btn(page, "关闭").click();
  }
  step("本地声效搜索、外部音效源和凭证状态已核验");
  assert.deepEqual(result.errors, []);
} finally {
  await fs.writeFile(
    path.join(out, "acceptance.json"),
    JSON.stringify(result, null, 2),
  );
  await page.screenshot({ path: path.join(out, "last.png") }).catch(() => {});
  await browser.close();
}
