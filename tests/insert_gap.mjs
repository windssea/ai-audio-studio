// Browser stage of verify_insert_gap.py. Both editors use the same disposable project.
import assert from "node:assert/strict";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const [url, output] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage(), other = await context.newPage();
  await Promise.all([page.goto(url), other.goto(url)]);
  const button = (p, name) => p.getByRole("button", { name, exact: true });
  const rev = (n) => Promise.all([page, other].map((p) =>
    expect(p.locator(".sync em")).toHaveText("r" + n)));
  const open = (p) => button(p, "插入空白…").click();
  await rev(1);
  await button(page, "前进一秒").click();
  await button(page, "前进一秒").click();
  await open(page);
  const dialog = page.getByRole("dialog", { name: "插入空白" });
  await expect(dialog).toContainText("00:02.000");
  await expect(dialog).toContainText("所有音轨");
  await expect(dialog.getByLabel("空白时长（秒）")).toHaveValue("2");
  await page.screenshot({ path: path.join(output, "dialog.png") });
  const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/ops"));
  await button(page, "插入空白").click();
  assert.deepEqual((await sent).postDataJSON(), {
    revision: 1, ops: [{ type: "insert-gap", at: 96000, duration: 96000 }],
  });
  await rev(2);
  const snapshot = () => page.evaluate(async () => {
    const id = new URL(location.href).searchParams.get("project");
    return (await fetch("/api/projects/" + id)).json();
  });
  const inserted = await snapshot();
  await button(page, "撤销").click();
  await rev(3);
  const undone = await snapshot();
  await button(page, "重做").click();
  await rev(4);
  assert.deepEqual((await snapshot()).clips, inserted.clips);
  const preview = page.waitForResponse((r) => r.url().includes("/preview?") && r.status() === 200);
  await button(page, "播放").click();
  assert.equal(new URL((await preview).url()).searchParams.get("revision"), "4");
  await expect(page.locator(".statusbar > span").first()).toHaveText("播放");
  await button(page, "暂停").click();
  await button(page, "回到开始").click();
  for (let i = 0; i < 3; i++) await button(page, "前进一秒").click();

  // Both editors open revision 4. One commits inside the new silence.
  await open(other);
  await open(page);
  await dialog.getByLabel("空白时长（秒）").fill("0.25");
  await button(page, "插入空白").click();
  await rev(5);
  const quarter = await snapshot();
  const rejected = other.waitForResponse((r) => r.url().endsWith("/ops") && r.status() === 409);
  await button(other, "插入空白").click();
  assert.equal((await rejected).headers()["x-studio-revision"], "5");
  await expect(other.getByRole("alert")).toContainText("版本冲突");
  assert.deepEqual((await snapshot()).clips, quarter.clips);
  await button(page, "撤销").click();
  await rev(6);
  await page.reload();
  await rev(6);
  assert.deepEqual((await snapshot()).clips, inserted.clips);
  await page.screenshot({ path: path.join(output, "timeline.png") });
  console.log(JSON.stringify({ inserted, undone, quarter }));
} finally {
  await browser.close();
}
