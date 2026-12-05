import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (path: string): string => readFileSync(path, "utf8");
const router = read("src/main/softNavigation.ts");
for (const route of ["index", "about", "blog", "resources", "guestbook", "chat", "reader"]) {
    assert.match(router, new RegExp('SOFT_PAGES[^\\n]*"' + route + '"'));
}
assert.match(router, /positionLiveShell\(current, shellSlot, liveShell\)/);
assert.match(router, /history\.pushState/);
assert.match(router, /history\.replaceState/);
assert.match(router, /popstate/);
assert.doesNotMatch(router, /location\.(?:assign|replace|reload)\(/);
assert.match(read("src/reader/storyData.ts"), /navigateInternal\(url\)/);
assert.doesNotMatch(read("src/reader/storyData.ts"), /location\.search\s*=/);
assert.doesNotMatch(read("src/reader/bookmarks.tsx"), /location\.search\s*=/);
assert.match(read("src/main.ts"), /mountReader\(\)/);
assert.match(read("src/main.ts"), /mountChat\(\)/);
assert.match(read("src/chat/session.ts"), /stop: \(\): void/);
assert.match(read("src/window/bootstrap.ts"), /if \(id === "terminal"\) continue/);
console.log("[soft-navigation] Seven routes share the live terminal; route lifecycle and reader history contracts present.");
