import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

const url = process.env.LEDGER_TEST_PAGE;
const origin = "https://travel-ledger-sync-jiananwangg.pages.dev";
const browser = await chromium.launch({ headless: true });
try {
  const socketsBlocked = new Map();
  const httpsTraffic = new Map();
  async function session(device = {}) {
    const context = await browser.newContext(device);
    await context.routeWebSocket("**/room/**", route => {
      socketsBlocked.set(context, (socketsBlocked.get(context) || 0) + 1);
      return route.close();
    });
    await context.addInitScript(() => {
      window.structuredClone = undefined;
      AbortSignal.timeout = undefined;
      Object.defineProperty(navigator, "clipboard", {
        value: { async writeText(value) { window.testInvite = value; } }
      });
    });
    const page = await context.newPage();
    httpsTraffic.set(page, []);
    page.on("response", response => {
      const address = new URL(response.url());
      if (address.origin === origin && address.pathname.startsWith("/room/") && response.ok()) {
        httpsTraffic.get(page).push(response.request().method());
      }
    });
    page.on("dialog", dialog => dialog.accept());
    return page;
  }
  const a = await session();
  const b = await session(devices["Pixel 7"]);
  const fallbackReady = page => page.locator("#syncStatus").filter({ hasText: "兼容模式" }).waitFor({ timeout: 18000 });
  await a.goto(url);
  await a.getByRole("button", { name: "共享行程", exact: true }).click();
  await a.waitForFunction(() => typeof window.testInvite === "string");
  const invitation = await a.evaluate(() => window.testInvite);
  assert.ok(invitation.startsWith(url + "#trip="));
  await b.goto(invitation);
  await Promise.all([fallbackReady(a), fallbackReady(b)]);
  assert.equal(await b.locator("#stCount").textContent(), "0");
  const record = async (page, description, amount) => {
    await page.locator("#fDesc").fill(description);
    await page.locator("#fAmt").fill(amount);
    await page.getByRole("button", { name: /记下来/ }).click();
  };
  await Promise.all([record(a, "HTTPS 桌面测试", "37.5"), record(b, "HTTPS 手机测试", "12.5")]);
  for (const page of [a, b]) {
    await page.waitForFunction(() => document.getElementById("stCount").textContent === "2");
    assert.equal(await page.locator("#stTotal").textContent(), "¥50");
    assert.ok(socketsBlocked.get(page.context()), "the browser attempted and was denied WebSockets");
    assert.ok(httpsTraffic.get(page).includes("GET"));
    assert.ok(httpsTraffic.get(page).includes("POST"));
  }
  await b.reload();
  await fallbackReady(b);
  assert.equal(await b.locator("#stCount").textContent(), "2");
  await a.getByRole("button", { name: /明细与统计/ }).click();
  for (const amount of ["1", "0"]) {
    await a.getByTitle("删除", { exact: true }).last().click();
    await b.waitForFunction(count => document.getElementById("stCount").textContent === count, amount);
  }
  console.log("已禁用 WebSocket：桌面和手机通过普通 HTTPS 同时写入、相互可见，刷新后仍保留，删除也会同步。");
} finally {
  await browser.close();
}
