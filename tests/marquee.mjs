import { chromium, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
await fs.mkdir("test-results", { recursive: true });
const base = "http://127.0.0.1:17861",
  py = path.resolve(".venv/Scripts/python.exe");
const cli = (...args) =>
  JSON.parse(
    execFileSync(py, ["scripts/studio.py", ...args.map(String)], {
      encoding: "utf8",
    }),
  );
const project = cli(
    "new",
    "框选剪辑 · 验收 " + new Date().toLocaleTimeString("en-GB"),
  ),
  id = project.id;
const source = cli("assets").find((a) => a.name === "玻璃 · 轻触.wav");
const offsets = [1, 3, 6, 32, 34, 36];
const ops = offsets.map((sec, i) => ({
  type: "add",
  asset: source.id,
  track: "dialogue",
  name: "框选 " + (i + 1),
  start: sec * 48000,
  sourceIn: 24000,
  sourceOut: sec >= 32 ? 120000 : 72000,
}));
const d = await (
  await fetch(base + "/api/projects/" + id + "/ops", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: 0, ops }),
  })
).json();
const browser = await chromium.launch({ channel: "chrome" }),
  p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const button = (n) => p.getByRole("button", { name: n, exact: true }),
  el = (i) => p.locator('[data-id="' + d.clips[i].id + '"]');
const before = d.clips.map((c) => c.start),
  evidence = { id, trials: [] };
async function dragBox(from, to, count) {
  await p.mouse.move(...from);
  await p.mouse.down();
  await p.mouse.move(...to, { steps: 7 });
  await expect(p.locator(".marquee-rect")).toBeVisible();
  await expect(p.locator(".clip.chosen")).toHaveCount(count);
  await p.screenshot({ path: "test-results/marquee.png" });
  await p.mouse.up();
  await expect(p.locator(".marquee-rect")).toHaveCount(0);
  await expect(p.locator(".clip.chosen")).toHaveCount(count);
}
async function shift(index, indices, rev) {
  const box = await el(index).boundingBox();
  await p.mouse.move(box.x + 12, box.y + 23);
  await p.mouse.down();
  await p.mouse.move(box.x + 40, box.y + 23, { steps: 6 });
  await p.mouse.up();
  await expect(p.locator(".sync em")).toHaveText("r" + (rev + 1));
  const changed = cli("read", id),
    delta = changed.clips[index].start - before[index];
  assert.ok(delta > 0);
  for (let i = 0; i < before.length; i++) {
    assert.equal(
      changed.clips[i].start,
      before[i] + (indices.includes(i) ? delta : 0),
    );
    assert.equal(changed.clips[i].sourceIn, d.clips[i].sourceIn);
  }
  await button("撤销").click();
  await expect(p.locator(".sync em")).toHaveText("r" + (rev + 2));
  assert.deepEqual(
    cli("read", id).clips.map((c) => c.start),
    before,
  );
  evidence.trials.push({
    indices,
    delta,
    revisionBefore: rev,
    afterDrag: rev + 1,
    afterUndo: rev + 2,
    restoredStarts: before,
  });
}
try {
  await p.goto(base + "/?project=" + id);
  await expect(p.locator(".sync em")).toHaveText("r1");
  const first = await el(0).boundingBox(),
    second = await el(1).boundingBox();
  await dragBox(
    [first.x - 20, first.y + 10],
    [second.x + second.width + 5, second.y + 40],
    2,
  );
  await shift(0, [0, 1], 1);
  await p.getByLabel("时间轴滚动").focus();
  await p.getByLabel("时间轴滚动").press("End");
  const a = await el(3).boundingBox(),
    c = await el(5).boundingBox();
  await button("框选").click();
  await dragBox([a.x + 14, a.y + 14], [c.x + 20, c.y + 42], 3);
  await expect(button("框选")).toHaveAttribute("aria-pressed", "false");
  await shift(4, [3, 4, 5], 3);
  const ruler = await p.locator(".ruler").boundingBox();
  await p.mouse.move(ruler.x + 50, ruler.y + 10);
  await p.mouse.down();
  await p.mouse.move(ruler.x + 140, ruler.y + 10, { steps: 6 });
  await p.mouse.up();
  await expect(p.locator(".loop-band")).toBeVisible();
  assert.equal(cli("read", id).revision, 5);
  evidence.rulerSelectionRevision = 5;
  await fs.writeFile(
    "test-results/marquee.json",
    JSON.stringify(evidence, null, 2),
  );
  console.log(evidence);
} finally {
  await browser.close();
}
