import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
await fs.mkdir("test-results", { recursive: true });
const base = "http://127.0.0.1:17861",
  py = path.resolve(".venv/Scripts/python.exe");
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "audio-studio-tracks-"));
const cli = (...args) =>
  JSON.parse(
    execFileSync(py, ["scripts/studio.py", ...args.map(String)], {
      encoding: "utf8",
    }),
  );
let d = cli("new", "多轨编排 · 验收 " + new Date().toLocaleTimeString("en-GB"));
const id = d.id;
async function edit(ops) {
  const r = spawnSync(
    py,
    [
      "scripts/studio.py",
      "edit",
      id,
      "--revision",
      String(d.revision),
      "--input",
      "-",
    ],
    { input: JSON.stringify(ops), encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stdout);
  d = JSON.parse(r.stdout).document;
  return d;
}
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({
    viewport: { width: 1494, height: 624 },
    deviceScaleFactor: 1.25,
  }),
  errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const button = (n) => p.getByRole("button", { name: n, exact: true });
const clip = (track) => p.locator('[data-track="' + track + '"] .clip');
const pulseName = "三个脉冲 · 波形验收.wav",
  pulsePath = path.join(temp, pulseName);
execFileSync("ffmpeg", [
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "aevalsrc=0.8*sin(2*PI*880*t)*(between(t\\,1.25\\,1.31)+between(t\\,2.25\\,2.31)+between(t\\,4.25\\,4.31)):s=48000:d=6",
  pulsePath,
]);
const pulse = await (
  await fetch(base + "/api/assets/path", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: pulsePath }),
  })
).json();
assert.ok(pulse.id, JSON.stringify(pulse));
const report = { id, checks: [], peaks: [], views: [], outputs: {} };
async function layout(label) {
  const result = await p.evaluate(() => {
    const rect = (x) => x.getBoundingClientRect(),
      rows = [...document.querySelectorAll(".track-label")],
      lanes = [...document.querySelectorAll(".lane")],
      names = rows.map((row) => {
        const name = row.querySelector(".track-name strong"),
          mute = row.querySelector('button[aria-label$=" 静音"]');
        return {
          name: name.textContent,
          w: rect(name).width,
          h: rect(name).height,
          overlap: rect(name).right > rect(mute).left + 0.1,
          nowrap: getComputedStyle(name).whiteSpace,
        };
      });
    const scroll = document.querySelector(".track-scroll"),
      bar = rect(document.querySelector(".transport-bar"));
    return {
      viewport: [innerWidth, innerHeight],
      bar: bar.height,
      drawer: document
        .querySelector(".drawer-control")
        .getAttribute("aria-expanded"),
      width: rect(document.querySelector(".timeline")).width,
      unusedBelowLast: Math.max(
        0,
        scroll.clientHeight -
          document.querySelector(".timeline-body").clientHeight,
      ),
      headerDelta: Math.max(
        0,
        ...rows.map((r, i) => Math.abs(rect(r).y - rect(lanes[i]).y)),
        ...rows.map((r, i) => Math.abs(rect(r).height - rect(lanes[i]).height)),
      ),
      canvasesOutsideClips: [...document.querySelectorAll("canvas")].filter(
        (c) => !c.closest(".clip-wave"),
      ).length,
      monitors: document.querySelectorAll("video,.monitor,.assistant").length,
      names,
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  assert.equal(result.monitors, 0);
  assert.equal(result.canvasesOutsideClips, 0);
  assert.ok(result.headerDelta <= 1, JSON.stringify(result));
  assert.ok(
    result.names.every(
      (n) => n.w > 24 && n.h <= 20 && !n.overlap && n.nowrap === "nowrap",
    ),
  );
  assert.ok(result.bar <= 44);
  assert.ok(result.overflow <= 1);
  assert.ok(result.unusedBelowLast < 13);
  report.views.push({ label, ...result });
}
async function peaks(id, expected, label) {
  const view = p.locator('[data-id="' + id + '"]');
  await expect(view.locator("canvas").first()).toBeVisible();
  await expect
    .poll(
      async () =>
        await view.locator("canvas").first().getAttribute("data-draw-version"),
    )
    .not.toBeNull();
  const v = await view.evaluate((el) => {
    const wave = el.querySelector(".clip-wave"),
      lane = el.closest(".lane"),
      scale = +wave.dataset.samplesPerPixel;
    const r = el.getBoundingClientRect(),
      wr = wave.getBoundingClientRect(),
      lr = lane.getBoundingClientRect(),
      px = [];
    for (const canvas of wave.querySelectorAll("canvas")) {
      const cr = canvas.getBoundingClientRect(),
        ctx = canvas.getContext("2d"),
        image = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let x = 0; x < canvas.width; x++) {
        let hits = 0;
        for (let y = 0; y < canvas.height; y++)
          if (image[4 * (y * canvas.width + x) + 3] > 128) hits++;
        if (hits > canvas.height * 0.3)
          px.push(cr.x - lr.x + (x * cr.width) / canvas.width);
      }
    }
    const runs = [];
    for (const x of px) {
      const last = runs.at(-1);
      if (last && x - last[1] < 1.5) last[1] = x;
      else runs.push([x, x]);
    }
    return {
      scale,
      centers: runs.map(([a, b]) => (a + b) / 2),
      clipLeft: r.x - lr.x,
      clipWidth: r.width,
      sourceStart: +wave.dataset.sourceStart,
      track: wave.dataset.waveTrack,
      owner: wave.dataset.waveClip,
      inside:
        wr.top >= r.top &&
        wr.bottom <= r.bottom + 0.001 &&
        wr.left >= r.left &&
        wr.right <= r.right + 0.001,
    };
  });
  assert.ok(v.inside);
  assert.equal(v.owner, id);
  assert.equal(v.centers.length, expected.length, JSON.stringify(v));
  const delta = v.centers.map((x, i) =>
    Math.abs(
      x - (v.clipLeft + (expected[i] * 48000 - v.sourceStart) / v.scale),
    ),
  );
  assert.ok(
    delta.every((n) => n < 2.8),
    JSON.stringify({ v, delta, expected }),
  );
  report.peaks.push({
    label,
    ...v,
    expectedSourceSeconds: expected,
    errorsCssPx: delta,
  });
}
try {
  await p.goto(base + "/?project=" + id);
  await expect(p.locator(".section-title small")).toHaveText("5 轨");
  await expect(button("素材库")).toHaveAttribute("aria-expanded", "false");
  await edit([
    {
      type: "add",
      track: "dialogue",
      asset: pulse.id,
      start: 33600,
      sourceIn: 48000,
      sourceOut: 144000,
    },
  ]);
  await expect(clip("dialogue")).toHaveCount(1);
  const original = d.clips[0].id;
  await peaks(original, [1.28, 2.28], "有源入点的首段");
  await layout("宽矮窗口收起");
  await p.locator(".ruler").click({ position: { x: 60, y: 10 } });
  const pos = await p.locator("main").getAttribute("data-pos");
  await button("素材库").click();
  await expect(button("素材库")).toHaveAttribute("aria-expanded", "true");
  await layout("宽矮窗口展开");
  assert.equal(await p.locator("main").getAttribute("data-pos"), pos);
  await p.reload();
  await expect(button("素材库")).toHaveAttribute("aria-expanded", "true");
  const input = p.getByLabel("筛选素材");
  await input.fill("三个脉冲");
  const asset = p
    .getByRole("button", { name: "素材 " + pulseName, exact: true })
    .first();
  await asset.dragTo(p.locator('[data-track="foley"]'), {
    targetPosition: { x: 95, y: 22 },
  });
  await expect(clip("foley")).toHaveCount(1);
  d = cli("read", id);
  const dropped = d.clips.find((c) => c.track === "foley");
  await peaks(dropped.id, [1.28, 2.28, 4.28], "抽屉拖入拟音");
  await input.fill("");
  await p.screenshot({ path: "test-results/drawer-open.png" });
  await button("素材库").click();
  const zoom = await p.locator(".scale-tag").innerText();
  await button("素材库").click();
  await button("素材库").click();
  assert.equal(zoom, await p.locator(".scale-tag").innerText());
  await p.reload();
  await expect(button("素材库")).toHaveAttribute("aria-expanded", "false");
  for (const name of ["环境 · 六", "环境 · 七"]) {
    await button("添加音轨").click();
    await p.getByLabel("音轨名称").fill(name);
    await p.getByLabel("音轨用途").selectOption("ambience");
    await button("创建音轨").click();
    await expect(p.getByRole("dialog")).toHaveCount(0);
  }
  await expect(p.locator(".section-title small")).toHaveText("7 轨");
  d = cli("read", id);
  const seventh = d.tracks[6].id;
  await button("设置 环境 · 七").click();
  await p.getByLabel("音轨名称").fill("后景雨声");
  await p.getByLabel("排列位置").fill("6");
  await button("保存音轨").click();
  await expect(button("设置 后景雨声")).toBeVisible();
  await button("设置 后景雨声").click();
  await button("删除音轨（0 个片段）").click();
  await expect(p.locator(".section-title small")).toHaveText("6 轨");
  await button("撤销").click();
  await expect(p.locator(".section-title small")).toHaveText("7 轨");
  await button("重做").click();
  await expect(p.locator(".section-title small")).toHaveText("6 轨");
  await button("撤销").click();
  await expect(p.locator(".section-title small")).toHaveText("7 轨");
  d = cli("read", id);
  assert.equal(d.tracks[5].id, seventh);
  await edit([{ type: "split", id: original, at: 72000 }]);
  await expect(clip("dialogue")).toHaveCount(2);
  const right = d.clips.find(
    (c) => c.track === "dialogue" && c.id !== original,
  );
  await edit([
    { type: "clip", id: right.id, set: { track: seventh, start: 144000 } },
  ]);
  await expect(clip(seventh)).toHaveCount(1);
  await peaks(original, [1.28], "分割后左段");
  await peaks(right.id, [2.28], "换轨后右段");
  await button("放大").click();
  await peaks(right.id, [2.28], "放大后右段");
  await button("缩小").click();
  assert.equal(await p.locator('[data-track="sfx"] canvas').count(), 0);
  await edit([
    {
      type: "add",
      asset: pulse.id,
      track: "sfx",
      start: 32 * 48000,
      sourceIn: 48000,
      sourceOut: 144000,
    },
  ]);
  const far = d.clips.at(-1);
  const pan = p.getByLabel("时间轴滚动");
  await pan.focus();
  await pan.press("End");
  await peaks(far.id, [1.28, 2.28], "水平滚动到远端片段");
  await pan.press("Home");
  await edit([{ type: "delete", id: far.id }]);
  const fixture = JSON.parse(execFileSync(py, ["tests/fixtures.py", "--media-only"], { encoding: "utf8" }));
  const imported = await fetch(base + "/api/assets/path", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ base: fixture.root, path: fixture.raw }),
  });
  const raw = await imported.json();
  assert.ok(imported.ok && raw.id, JSON.stringify(raw));
  const tracks = [8, 9, 10, 11, 12].map((n) => ({
    type: "track.add",
    id: "external-" + n,
    role: "ambience",
    name: n === 12 ? "远场 · 十二" : "环境 " + n,
  }));
  await edit([
    ...tracks,
    {
      type: "add",
      track: "external-12",
      asset: raw.id,
      start: 144000,
      sourceIn: 96000,
      sourceOut: 240000,
    },
  ]);
  await expect(p.locator(".section-title small")).toHaveText("12 轨");
  await button("设置 远场 · 十二").scrollIntoViewIfNeeded();
  await button("设置 远场 · 十二").click();
  await p.getByLabel("音轨名称").fill("远场 · 收音");
  await button("保存音轨").click();
  await button("远场 · 收音 独奏").click();
  await expect(button("远场 · 收音 独奏")).toHaveClass("sel");
  d = cli("read", id);
  report.outputs.solo = cli(
    "render",
    id,
    "wav",
    "--revision",
    d.revision,
    "--wait",
  ).file;
  await button("远场 · 收音 独奏").click();
  await expect(button("远场 · 收音 独奏")).not.toHaveClass("sel");
  d = cli("read", id);
  for (const fmt of ["wav", "stems", "otio"])
    report.outputs[fmt] = cli(
      "render",
      id,
      fmt,
      "--revision",
      d.revision,
      "--wait",
    ).file;
  await p.setViewportSize({ width: 1366, height: 768 });
  await layout("笔记本十二轨");
  await p.screenshot({ path: "test-results/twelve-tracks.png" });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(120);
  await layout("窄屏十二轨");
  await p.screenshot({ path: "test-results/narrow.png" });
  const backup = path.join(temp, "twelve.json");
  cli("save", id, "--out", backup);
  const copy = cli("open", backup);
  assert.equal(copy.tracks.length, 12);
  assert.deepEqual(
    copy.clips.map((c) => [c.id, c.track, c.start, c.sourceIn, c.sourceOut]),
    d.clips.map((c) => [c.id, c.track, c.start, c.sourceIn, c.sourceOut]),
  );
  report.restored = copy.id;
  report.lastTrack = d.tracks.at(-1);
  report.lastClip = d.clips.find((c) => c.track === "external-12");
  report.checks = [
    "UI 新建第六、七轨并重复用途",
    "轨道改名、排序、删除、撤销、重做保留 ID",
    "CLI 批量加到第十二轨、放置原录音",
    "滚到末轨改名、独奏与混音",
    "保存副本并恢复十二条轨道和源区间",
    "素材抽屉刷新记忆、拖入音频",
    "三个宽度、两个缩放与已知空轨",
  ];
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "test-results/twelve.json",
    JSON.stringify(report, null, 2),
  );
  console.log(report.checks);
} finally {
  await p.screenshot({ path: "test-results/tracks-last.png" });
  await b.close();
}
