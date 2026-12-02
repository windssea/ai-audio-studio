import { execFileSync } from "node:child_process";
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const base = "http://127.0.0.1:17861";
const report = {};
const button = (n) => p.getByRole("button", { name: n, exact: true });
const dialog = () => p.getByRole("dialog");
const read = async () => {
  const id = await p.evaluate(() => localStorage.getItem("studio-project"));
  return (await fetch(base + "/api/projects/" + id)).json();
};
async function saveClip(track, fn) {
  await p
    .locator('[data-track="' + track + '"] .clip')
    .first()
    .dblclick();
  await fn();
  await button("应用修改").click();
  await expect(dialog()).toHaveCount(0);
}
try {
  const fixture = execFileSync(
    path.resolve(".venv/Scripts/python.exe"),
    [
      "-c",
      "from backend.demo import create;print(create('效果处理验收')['id'])",
    ],
    { encoding: "utf8" },
  ).trim();
  await p.goto(base + "/?project=" + fixture);
  await expect(p.locator(".sync")).toContainText("已同步");
  const d = await read();
  report.project = d.id;
  await saveClip("bgm", async () => {
    await p.getByLabel("对白触发 BGM 闪避").check();
    await p.getByLabel("片段增益（dB）").fill("-2");
    await p.getByLabel("声像（−1 左 / +1 右）").fill("0.4");
  });
  await saveClip("ambience", async () => {
    await p.getByLabel("自动降噪").check();
    await p.getByLabel("响度标准化至 −16 LUFS").check();
  });
  await button("环境音 独奏").click();
  await expect(button("环境音 独奏")).toHaveClass("sel");
  await button("环境音 独奏").click();
  await p.getByLabel("环境音 音量").focus();
  await p.getByLabel("环境音 音量").press("ArrowLeft");
  await expect(p.getByLabel("环境音 音量")).toHaveValue("-1");
  await p.locator('[data-track="dialogue"] .clip').click();
  await p.locator(".ruler").click({ position: { x: 125, y: 12 } });
  await button("分割片段 (S)").click();
  await expect(p.locator('[data-track="dialogue"] .clip')).toHaveCount(2);
  await button("撤销").click();
  await expect(p.locator('[data-track="dialogue"] .clip')).toHaveCount(1);
  const trim = p.locator('[data-track="foley"] .handle.out');
  const box = await trim.boundingBox();
  const before = (await read()).clips.find((x) => x.track === "foley");
  await p.mouse.move(box.x + 2, box.y + 10);
  await p.mouse.down();
  await p.mouse.move(box.x - 20, box.y + 10, { steps: 5 });
  await p.mouse.up();
  await expect
    .poll(
      async () =>
        (await read()).clips.find((x) => x.track === "foley").sourceOut,
    )
    .toBeLessThan(before.sourceOut);
  await button("放大").click();
  await button("缩小").click();
  await button("适配全片").click();
  await button("播放").click();
  await expect(p.locator(".statusbar")).toContainText("播放", {
    timeout: 30000,
  });
  await button("暂停").click();
  await button("导出").click();
  await button("开始导出").click();
  await expect(p.locator(".render-result a")).toBeVisible({ timeout: 120000 });
  const audio = p.waitForEvent("download");
  await p.locator(".render-result a").click();
  await (await audio).saveAs(path.resolve("test-results/effects.wav"));
  await button("关闭").click();
  async function skill(name, body) {
    const response = await fetch(
      base + "/api/projects/" + d.id + "/skills/" + name,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  }
  const current = await read();
  const matches = await skill("sound-search", {
    revision: current.revision,
    action: "match",
    keywords: ["玻璃", "轻触"],
    seconds: 2,
  });
  assert.ok(matches[0].name.includes("玻璃"));
  report.match = matches[0].name;
  const context = await skill("audio-director", {
    revision: current.revision,
    action: "read",
  });
  assert.equal(context.project.id, d.id);
  const arranged = await skill("audio-director", {
    revision: context.project.revision,
    action: "arrange",
    ops: [
      {
        type: "add",
        asset: matches[0].asset,
        track: "sfx",
        start: 480000,
        sourceIn: 0,
        sourceOut: 12000,
      },
    ],
  });
  await expect(p.locator(".sync em")).toHaveText("r" + arranged.revision);
  report.director = { track: "sfx", atSeconds: 10, durationSeconds: 0.25 };
  report.final = (await read()).revision;
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "test-results/effects.json",
    JSON.stringify(report, null, 2),
  );
  console.log(report);
} finally {
  await p.screenshot({ path: "test-results/effects-last.png" });
  await b.close();
}
