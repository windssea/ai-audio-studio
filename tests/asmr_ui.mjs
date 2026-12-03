// Playwright browser verification for ASMR Audio Optimizer panel, timeline tag overlays, context menu, and responsive viewports.
import assert from "node:assert/strict";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const [url, outputDir] = process.argv.slice(2);
assert.ok(url && outputDir, "Usage: node tests/asmr_ui.mjs <project_url> <output_dir>");

const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 860 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  await page.goto(url, { waitUntil: "networkidle" });
  await expect(page.locator(".clip").first()).toBeVisible({ timeout: 10000 });

  // Click first clip to ensure selection
  await page.locator(".clip").first().click();

  // 1. Open ASMR Optimizer modal via toolbar button
  await page.getByRole("button", { name: "ASMR 优化", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ASMR 专属音频优化与触发音分析" });
  await expect(dialog).toBeVisible();

  // Verify all 6 presets exist
  for (const id of ["whisper", "tapping", "satisfying", "brushing", "sleep", "binaural"]) {
    await expect(dialog.locator(`[data-preset="${id}"]`)).toBeVisible();
  }

  // Switch preset to sleep and check slider updates
  await dialog.locator('[data-preset="sleep"]').click();
  await expect(dialog.getByLabel("真峰值目标")).toHaveValue("-4");
  await expect(dialog.getByLabel("整体响度目标")).toHaveValue("-26");
  await expect(dialog.getByLabel("剪辑交叉淡化")).toHaveValue("400");
  await dialog.locator(".dialog-body").evaluate((el) => { el.scrollTop = 0; });
  await page.screenshot({ path: path.join(outputDir, "00-asmr-presets-cards.png") });

  // Switch to tapping, tweak denoise slider, check JSON preview & copy JSON
  await dialog.locator('[data-preset="tapping"]').click();
  await expect(dialog.getByLabel("高通滤波")).toHaveValue("40");
  await dialog.getByLabel("降噪幅度").fill("3");
  await dialog.locator(".asmr-json-box summary").click();
  await expect(dialog.locator(".asmr-json-pre")).toContainText('"preset": "tapping"');
  await expect(dialog.locator(".asmr-json-pre")).toContainText('"denoiseDb": 3');

  await dialog.getByRole("button", { name: "复制优化配置 JSON" }).click();
  await expect(dialog.getByRole("button", { name: "已复制配置 JSON" })).toBeVisible();

  await page.screenshot({ path: path.join(outputDir, "01-asmr-presets-panel.png") });

  // Apply ASMR optimization to current clip
  const applyResp = page.waitForResponse(
    (r) => r.url().endsWith("/ops") && r.request().method() === "POST" && r.status() === 200,
  );
  await dialog.getByRole("button", { name: "应用到当前片段" }).click();
  await applyResp;
  await expect(dialog.locator(".asmr-pill.active")).toContainText("当前已启用");

  // 2. Switch to Analysis & Loop tab, run analysis
  await dialog.getByRole("tab", { name: "触发音分析与无缝循环" }).click();
  const analyzeResp = page.waitForResponse(
    (r) => r.url().includes("/asmr/analyze") && r.status() === 200,
  );
  await dialog.getByRole("button", { name: "分析当前片段" }).click();
  await analyzeResp;

  await expect(dialog.locator(".asmr-metrics-grid")).toBeVisible();
  await expect(dialog.locator(".asmr-quality-box")).toBeVisible();
  await expect(dialog.locator(".asmr-marker-item").first()).toBeVisible();

  // Click first anomaly marker in list to verify playhead seeks
  const anomalyBtn = dialog.locator(".asmr-marker-item.cat-anomaly").first();
  await expect(anomalyBtn).toBeVisible();
  await anomalyBtn.click();
  const posAfterMarker = Number(await page.locator("main.studio").getAttribute("data-pos"));
  assert.ok(posAfterMarker > 0, `Expected playhead to seek to anomaly, got ${posAfterMarker}`);

  await page.screenshot({ path: path.join(outputDir, "02-asmr-analysis-report.png") });

  // Commit analysis markers to timeline
  const tagResp = page.waitForResponse(
    (r) => r.url().endsWith("/ops") && r.request().method() === "POST" && r.status() === 200,
  );
  await dialog.getByRole("button", { name: /将分析标记显示到时间轴/ }).click();
  await tagResp;

  // Close modal with Escape and verify timeline shows ASMR badge + colored trigger bars
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const firstClip = page.locator(".clip").first();
  await expect(firstClip.locator(".badge-asmr")).toHaveText("ASMR");
  await expect(firstClip.locator(".clip-asmr-tags")).toBeVisible();
  const tagBarsCount = await firstClip.locator(".asmr-tag-bar").count();
  assert.ok(tagBarsCount >= 3, `Expected >= 3 timeline ASMR tag bars, got ${tagBarsCount}`);

  // Reset playhead to 0, then click anomaly bar directly on timeline to verify quick jump
  await page.getByRole("button", { name: "回到开始" }).click();
  assert.equal(Number(await page.locator("main.studio").getAttribute("data-pos")), 0);
  await firstClip.locator('.asmr-tag-bar[data-asmr-tag="anomaly"]').first().click();
  const posAfterTimelineClick = Number(await page.locator("main.studio").getAttribute("data-pos"));
  assert.ok(
    posAfterTimelineClick > 48000 * 5,
    `Expected timeline anomaly click to seek near 8.6s, got ${posAfterTimelineClick}`,
  );

  await page.screenshot({ path: path.join(outputDir, "03-timeline-asmr-tags.png") });

  // 3. Right-click clip -> verify "ASMR 优化与触发音分析…" context menu item opens modal
  await firstClip.click({ button: "right" });
  const ctxItem = page.locator(".ctx-menu").getByRole("menuitem", { name: "ASMR 优化与触发音分析…" });
  await expect(ctxItem).toBeVisible();
  await page.screenshot({ path: path.join(outputDir, "04-clip-context-menu-asmr.png") });
  await ctxItem.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // 4. Verify zero horizontal overflow across 1440 / 680 / 580 viewports
  async function checkViewport(w, h, shotName) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(180);
    const overflow = await page.evaluate(() => {
      const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
      const topbar = document.querySelector(".topbar");
      const tools = document.querySelector(".timeline-tools");
      return {
        docOverflow,
        topbarOverflow: topbar ? topbar.scrollWidth - topbar.clientWidth : 0,
        toolsOverflow: tools ? tools.scrollWidth - tools.clientWidth : 0,
      };
    });
    assert.ok(
      overflow.docOverflow <= 1 && overflow.topbarOverflow <= 1 && overflow.toolsOverflow <= 1,
      `Overflow detected at ${w}x${h}: ${JSON.stringify(overflow)}`,
    );
    if (shotName) {
      await page.screenshot({ path: path.join(outputDir, shotName) });
    }
  }

  await checkViewport(1440, 860, null);
  await checkViewport(680, 720, "05-responsive-680.png");
  await checkViewport(580, 700, "06-responsive-580.png");

  assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);
  console.log(
    JSON.stringify({
      ok: true,
      tagBarsCount,
      posAfterMarker,
      posAfterTimelineClick,
      viewportsChecked: [1440, 680, 580],
    }),
  );
} finally {
  await browser.close();
}
