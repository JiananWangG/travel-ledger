import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
import { setTimeout as sleep } from "node:timers/promises";

const url = "https://jiananwangg.github.io/travel-ledger/";
const expected = process.env.LEDGER_EXPECT_ORIGIN;
for (let attempt = 0; attempt < 30; attempt++) {
  const response = await fetch(url + "sync.js?" + Date.now(), { signal: AbortSignal.timeout(8000) });
  if (response.ok && (await response.text()).includes(expected)) break;
  if (attempt === 29) throw new Error("GitHub Pages has not published the current frontend");
  await sleep(3000);
}
const browser = await chromium.launch({ headless: true });
try {
  const desktop = await browser.newContext();
  const mobile = await browser.newContext(devices["Pixel 7"]);
  await desktop.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(value) { window.testInvite = value; } }
    });
  });
  const a = await desktop.newPage();
  const b = await mobile.newPage();
  const writes = new Map([[a, []], [b, []]]);
  for (const page of [a, b]) {
    page.on("response", response => {
      if (response.request().method() === "PUT" && response.ok()) writes.get(page).push(new URL(response.url()).origin);
    });
  }
  const setup = page => page.on("dialog", dialog => dialog.accept());
  setup(a); setup(b);
  const synced = page => page.locator("#syncStatus").filter({ hasText: "已同步" }).waitFor();
  await a.goto(url);
  await a.getByRole("button", { name: "共享行程", exact: true }).click();
  await a.waitForFunction(() => typeof window.testInvite === "string");
  const invitation = await a.evaluate(() => window.testInvite);
  assert.ok(invitation.startsWith(url + "#trip="));
  await b.goto(invitation);
  await Promise.all([synced(a), synced(b)]);
  assert.equal(await b.locator("#stCount").textContent(), "0");
  async function record(page, description, amount) {
    await page.locator("#fDesc").fill(description);
    await page.locator("#fAmt").fill(amount);
    await page.getByRole("button", { name: /记下来/ }).click();
  }
  await Promise.all([record(a, "桌面测试车票", "37.50"), record(b, "手机测试餐费", "12.50")]);
  for (const page of [a, b]) {
    await page.waitForFunction(() => document.getElementById("stCount").textContent === "2");
    assert.equal(await page.locator("#stTotal").textContent(), "¥50");
    await page.getByRole("button", { name: /明细与统计/ }).click();
    for (const detail of ["桌面测试车票", "手机测试餐费"]) await page.getByText(detail, { exact: true }).waitFor();
    assert.ok(writes.get(page).includes(expected), "device saved its entry via " + expected);
  }
  await b.reload();
  await synced(b);
  assert.equal(await b.locator("#stCount").textContent(), "2");
  if (expected.endsWith(".pages.dev")) {
    const fallback = await browser.newContext();
    await fallback.route(expected + "/**", route => route.abort());
    await fallback.routeWebSocket(expected.replace("https:", "wss:") + "/**", route => route.close());
    const c = await fallback.newPage();
    await c.goto(invitation);
    await synced(c);
    assert.equal(await c.locator("#stCount").textContent(), "2");
    await record(c, "原入口切换验证", "1");
    await a.waitForFunction(() => document.getElementById("stCount").textContent === "3");
    await fallback.close();
  }
  const left = expected.endsWith(".pages.dev") ? ["2", "1", "0"] : ["1", "0"];
  for (const amount of left) {
    await a.getByTitle("删除", { exact: true }).last().click();
    await b.waitForFunction(count => document.getElementById("stCount").textContent === count, amount);
  }
  console.log("正式网站：桌面与手机浏览器会话双向同步成功，两笔同时提交、刷新保留、删除同步");
} finally {
  await browser.close();
}
