import assert from "node:assert/strict";
import { chromium } from "playwright";

const sha = process.env.GITHUB_SHA;
const token = process.env.GITHUB_TOKEN;
assert.ok(sha && token, "Missing CI identity");
const api = "https://api.github.com/repos/kittyCrypto-gg/website/commits/" + sha + "/check-runs";
let deployment = "";
for (let attempt = 0; attempt < 90; attempt++) {
    const res = await fetch(api, { headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" } });
    assert.ok(res.ok, "Cannot inspect Pages check");
    const body = await res.json();
    const check = body.check_runs.filter((item) => item.name === "Cloudflare Pages").sort((a, b) => b.id - a.id)[0];
    if (check?.status === "completed") {
        assert.equal(check.conclusion, "success", "Pages Production deployment failed");
        const match = /\/kittycrow-dev\/([0-9a-f-]{36})(?:$|[?&])/.exec(check.details_url);
        assert.ok(match, "Cannot identify Production Pages deployment");
        deployment = match[1];
        break;
    }
    await new Promise(resolve => setTimeout(resolve, 10000));
}
assert.ok(deployment, "No completed Pages Production deployment");
const url = "https://kittycrow.dev/";
console.log("[production] Pages deployment " + deployment + " for " + sha);
console.log("[production] " + url);
const browser = await chromium.launch({ headless: true });
try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const forbidden: string[] = [];
    page.on("websocket", ws => { if (new URL(ws.url()).hostname === "bash.kittycrow.dev") forbidden.push("retired shell"); });
    let nativeCore = false;
    page.on("response", response => {
        if (response.ok() && /^https:\/\/assets\.kittycrow\.dev\/mikuos\/native\/root-[0-9a-f]{16}\/core\.gz$/.test(response.url())) nativeCore = true;
    });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForFunction(() => document.querySelector(".xterm-rows")?.textContent?.includes("kitty@"), undefined, { timeout: 180000 });
    await page.locator(".xterm-helper-textarea").focus();
    await page.keyboard.type("which dd");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => [...document.querySelectorAll(".xterm-rows > div")].some(row => /^\/bin\/dd$/.test(row.textContent?.trim() ?? "")), undefined, { timeout: 60000 });
    assert.equal(nativeCore, true, "Guest did not load its native R2 core");
    assert.deepEqual(forbidden, [], "Retired WebSocket shell was opened");
    console.log("[production] Real browser boot, native R2 core and interactive which dd returned a guest executable");
} finally {
    await browser.close();
}
