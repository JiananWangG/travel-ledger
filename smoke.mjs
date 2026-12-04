import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { JSDOM, VirtualConsole } from "jsdom";
import WebSocket from "ws";

const pageURL = new URL("https://jiananwangg.github.io/travel-ledger/");
const localWorker = process.env.LEDGER_LOCAL_TEST;
const browserSessions = [];
const errors = [];
let copied;

async function getText(url) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200, String(url));
  return response.text();
}
const html = localWorker
  ? await readFile(new URL("./site/index.html", import.meta.url), "utf8") : await getText(pageURL);
let syncScript = localWorker
  ? await readFile(new URL("./site/sync.js", import.meta.url), "utf8") : await getText(new URL("sync.js", pageURL));
if (localWorker) syncScript = syncScript.replace('const origin = "";', 'const origin = ' + JSON.stringify(localWorker) + ";");
assert.match(html, /<script src="\.\/sync\.js"><\/script>/);
assert.doesNotMatch(syncScript, /const origin = ""/);
const inline = html.replace('<script src="./sync.js"></script>', () => "<script>" + syncScript + "</script>");

function browser(url) {
  const sockets = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", error => errors.push(error));
  const dom = new JSDOM(inline, {
    url: String(url), runScripts: "dangerously", virtualConsole, beforeParse(window) {
      window.confirm = () => true;
      window.structuredClone = structuredClone;
      window.AbortSignal = AbortSignal;
      window.fetch = (url, options) => fetch(url, {
        ...options, headers: { ...options?.headers, Origin: pageURL.origin }
      });
      window.WebSocket = class extends WebSocket {
        constructor(url) {
          super(url, { origin: pageURL.origin });
          this.on("error", () => {});
          sockets.push(this);
        }
      };
      Object.defineProperty(window.navigator, "clipboard", {
        value: { async writeText(url) { copied = url; } }
      });
    }
  });
  browserSessions.push({ dom, sockets });
  return dom.window;
}

async function waitFor(description, predicate) {
  const expires = Date.now() + 12500;
  while (Date.now() < expires) {
    if (errors.length) throw errors[0];
    if (predicate()) return;
    await sleep(75);
  }
  throw new Error(description);
}
const count = window => window.document.getElementById("stCount").textContent;
const ready = window => window.document.getElementById("syncStatus").textContent.includes("已同步");
const details = window => window.document.getElementById("expList").textContent;
function draft(window, description, amount) {
  window.document.getElementById("fDesc").value = description;
  window.document.getElementById("fAmt").value = amount;
}
try {
  const a = browser(pageURL);
  assert.equal(count(a), "0");
  await a.shareTrip();
  assert.ok(copied?.startsWith(pageURL.href + "#trip="),
    "copied a shared trip link: " + a.document.getElementById("toast").textContent);
  const b = browser(copied);
  await waitFor("both devices connected", () => ready(a) && ready(b));
  assert.equal(count(b), "0");

  draft(a, "设备 A · 车票", "37.5");
  draft(b, "设备 B · 餐费", "12.5");
  const start = Date.now();
  await Promise.all([a.addExpense(), b.addExpense()]);
  await waitFor("both sessions received both entries", () => (
    [a, b].every(window => count(window) === "2" &&
      details(window).includes("设备 A") && details(window).includes("设备 B") &&
      window.document.getElementById("stTotal").textContent === "¥50")
  ));
  console.log("两个独立会话同时记账并双向收到更新，用时 " + (Date.now() - start) + " 毫秒");
  const originalB = browserSessions.at(-1);
  originalB.sockets[0].terminate();
  await waitFor("second session disconnected", () => !ready(b));
  draft(a, "设备 A · 重连检查", "1");
  await a.addExpense();
  await waitFor("second session caught up after reconnect", () => ready(b) && count(b) === "3");
  const c = browser(copied);
  await waitFor("new session opened persisted ledger", () => ready(c) && count(c) === "3");
  for (const element of [...a.document.querySelectorAll('.exp-acts button[title="删除"]')]) {
    await a.deleteExpense(element.getAttribute("onclick").match(/'([^']+)'/)[1]);
  }
  await waitFor("test entries removed on both devices", () => [a, b, c].every(window => count(window) === "0"));
  console.log("验证通过：断线重连补齐、重新打开链接加载最新账本、删除实时同步");
} finally {
  for (const { dom, sockets } of browserSessions) {
    for (const socket of sockets) {
      socket.removeAllListeners("close");
      socket.terminate();
    }
    dom.window.close();
  }
}
