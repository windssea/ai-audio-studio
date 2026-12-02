import { chromium, expect } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
const py = path.resolve(".venv/Scripts/python.exe");
const cli = (...args) =>
  JSON.parse(
    execFileSync(py, ["scripts/studio.py", ...args.map(String)], {
      encoding: "utf8",
    }),
  );
await fs.mkdir("test-results", { recursive: true });
const base = "http://127.0.0.1:17861";
const seed = cli(
  "new",
  "组合剪辑 · 验收 " + new Date().toLocaleTimeString("en-GB"),
);
const id = seed.id,
  asset = cli("assets").find((a) => a.name === "玻璃 · 轻触.wav");
const ranges = [
  [1, 0.12, 1.32],
  [3.3, 0.3, 1.08],
  [5, 0.62, 2.52],
  [9, 0.7, 3.13],
];
const ops = ranges.map(([s, a, b], i) => ({
  type: "add",
  track: "foley",
  asset: asset.id,
  start: s * 48000,
  sourceIn: Math.round(a * 48000),
  sourceOut: Math.round(b * 48000),
  name: ["玻璃 A", "中间保留", "玻璃 B", "玻璃 C"][i],
}));
const init = await (
  await fetch(base + "/api/projects/" + id + "/ops", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: 0, ops }),
  })
).json();
const initial = init.clips.map((c) => c.start),
  chosen = [0, 2, 3];
const browser = await chromium.launch({ channel: "chrome" }),
  ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const p = await ctx.newPage(),
  other = await ctx.newPage();
const read = () => cli("read", id),
  starts = () => read().clips.map((c) => c.start);
const el = (i) => p.locator('[data-id="' + init.clips[i].id + '"]');
const btn = (n) => p.getByRole("button", { name: n, exact: true });
async function revision(n) {
  await expect(p.locator(".sync em")).toHaveText("r" + n);
  await expect(other.locator(".sync em")).toHaveText("r" + n);
}
async function drag(i, dx) {
  const box = await el(i).boundingBox();
  await p.mouse.move(box.x + 12, box.y + 21);
  await p.mouse.down();
  await p.mouse.move(box.x + 12 + dx, box.y + 21, { steps: 6 });
  await p.mouse.up();
}
try {
  await p.goto(base + "/?project=" + id);
  await other.goto(base + "/?project=" + id);
  await revision(1);
  await el(0).click();
  await el(2).click({ modifiers: ["Control"] });
  await el(3).click({ modifiers: ["Control"] });
  await expect(p.locator(".clip.chosen")).toHaveCount(3);
  await el(2).click({ modifiers: ["Control"] });
  await expect(p.locator(".clip.chosen")).toHaveCount(2);
  await el(2).click({ modifiers: ["Control"] });
  const sent = p.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/ops"),
  );
  await drag(2, 33);
  const payload = (await sent).postDataJSON();
  assert.equal(payload.ops.length, 1);
  assert.equal(payload.ops[0].type, "clips.move");
  await revision(2);
  const moved = starts(),
    delta = moved[0] - initial[0];
  assert.ok(delta > 0);
  for (let i = 0; i < 4; i++) {
    assert.equal(moved[i] - initial[i], chosen.includes(i) ? delta : 0);
    assert.equal(read().clips[i].sourceIn, init.clips[i].sourceIn);
    assert.equal(read().clips[i].sourceOut, init.clips[i].sourceOut);
  }
  await p.screenshot({ path: "test-results/group-edit.png" });
  await btn("撤销").click();
  await revision(3);
  assert.deepEqual(starts(), initial);
  await btn("重做").click();
  await revision(4);
  assert.deepEqual(starts(), moved);
  await drag(3, -270);
  await revision(5);
  const clamped = starts();
  assert.equal(clamped[0], 0);
  for (const i of chosen) assert.equal(clamped[i], moved[i] - moved[0]);
  assert.equal(clamped[1], initial[1]);
  await btn("撤销").click();
  await revision(6);
  assert.deepEqual(starts(), moved);
  const denied = spawnSync(
    py,
    ["scripts/studio.py", "edit", id, "--revision", "1", "--input", "-"],
    { input: JSON.stringify(payload.ops), encoding: "utf8" },
  );
  assert.equal(denied.status, 3);
  assert.equal(JSON.parse(denied.stdout).currentRevision, 6);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "group-audio-")),
    file = path.join(tmp, "timeline.json");
  cli("save", id, "--out", file);
  const re = cli("open", file);
  assert.deepEqual(
    re.clips.map((c) => c.start),
    moved,
  );
  await p
    .locator('[data-track="dialogue"]')
    .click({ position: { x: 15, y: 30 } });
  await expect(p.locator(".clip.chosen")).toHaveCount(0);
  const report = {
    id,
    initial,
    moved,
    deltaSamples: delta,
    clamped,
    untouchedIndex: 1,
    selectedIndices: chosen,
    ops: payload.ops,
    revisionAfterUndoRedo: 4,
    stale: JSON.parse(denied.stdout),
    restoredId: re.id,
    restoredStarts: re.clips.map((c) => c.start),
  };
  await fs.writeFile(
    "test-results/group-edit.json",
    JSON.stringify(report, null, 2),
  );
  console.log(report);
} finally {
  await browser.close();
}
