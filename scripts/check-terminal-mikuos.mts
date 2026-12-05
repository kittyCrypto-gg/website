import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import type { Metafile } from "esbuild";

const root = resolve(".");
const meta = JSON.parse(await readFile(resolve(root, ".build/esbuild-meta.json"), "utf8")) as Metafile;
const entries = Object.entries(meta.outputs);
const main = entries.find(([, output]) => output.entryPoint === "src/main.ts");
const terminal = entries.find(([, output]) => output.entryPoint === "src/terminal.ts");
assert.ok(main, "Missing emitted main");
assert.ok(terminal, "Missing emitted terminal");
const byPath = new Map(entries.map(([path, output]) => [resolve(root, path), output]));
function reachable(start: string): Set<string> {
    const seen = new Set<string>();
    const pending = [resolve(root, start)];
    while (pending.length > 0) {
        const path = pending.pop()!;
        if (seen.has(path)) continue;
        seen.add(path);
        const output = byPath.get(path);
        if (!output) continue;
        for (const item of output.imports) {
            if (item.external) continue;
            const direct = resolve(root, item.path);
            const relative = resolve(dirname(path), item.path);
            if (byPath.has(direct)) pending.push(direct);
            else if (byPath.has(relative)) pending.push(relative);
        }
    }
    return seen;
}
assert.ok(reachable(main[0]).has(resolve(root, terminal[0])), "Main does not load the terminal");
const paths = reachable(terminal[0]);
const code = (await Promise.all([...paths].map(path => readFile(path, "utf8")))).join("\n");
for (const marker of ["bootloader.js", "thistle.js", "website-config.json", "launchThistle", "rootBase"]) {
    assert.ok(code.includes(marker), "Missing mikuOS contract: " + marker);
}
assert.doesNotMatch(code, /bash\.kittycrow\.dev/i, "Retired shell endpoint reached");
for (const path of paths) {
    const output = byPath.get(path);
    assert.ok(output);
    for (const input of Object.keys(output.inputs)) {
        assert.doesNotMatch(input, /(?:^|\/)src\/terminal\/(?:transport|token)\.ts$/, "Retired shell transport reached");
    }
}
console.log("[terminal] Emitted main loads native mikuOS, no retired shell transport.");
