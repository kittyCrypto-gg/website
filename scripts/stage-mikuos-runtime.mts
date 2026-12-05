import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

interface RuntimeLock {
    source: string;
    websiteRevision: string;
    mikuOSRevision: string;
    archiveSha256: string;
}

export async function stageMikuOSRuntime(destination: string, expected: string): Promise<void> {
    const lockPath = "config/mikuos-runtime.json";
    let lock: RuntimeLock;
    try {
        lock = JSON.parse(await readFile(lockPath, "utf8")) as RuntimeLock;
    } catch (error) {
        throw new Error("Missing or invalid verified test-site runtime lock: " + lockPath, { cause: error });
    }
    if (lock.source !== "https://test.kittycrow.dev/" ||
        !/^[0-9a-f]{40}$/.test(lock.websiteRevision) ||
        lock.mikuOSRevision !== expected || !/^[0-9a-f]{64}$/.test(lock.archiveSha256)) {
        throw new Error("Invalid test-site runtime provenance or website mikuOS pin mismatch");
    }
    // This is a build-only transport. The browser uses individual native R2 assets.
    const url = "https://assets.kittycrow.dev/mikuos/runtime/" + lock.archiveSha256 + ".tar.gz";
    const temporary = await mkdtemp(join(tmpdir(), "mikuos-runtime-"));
    const archive = join(temporary, "runtime.tar.gz");
    try {
        console.log("[mikuOS] Fetching verified runtime from " + url);
        execFileSync("curl", [
            "--fail", "--silent", "--show-error", "--location",
            "--proto", "=https", "--proto-redir", "=https",
            "--connect-timeout", "15", "--max-time", "600", "--retry", "2",
            "--output", archive, url
        ], { stdio: "inherit" });
        const info = await lstat(archive).catch(() => null);
        if (!info?.isFile()) throw new Error("Missing downloaded test-site runtime archive: " + archive);
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(archive)) hash.update(chunk);
        if (hash.digest("hex") !== lock.archiveSha256) {
            throw new Error("Test-site runtime archive SHA-256 mismatch");
        }
        const listing = execFileSync("tar", ["-tzf", archive], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
        const files = new Set<string>();
        for (const entry of listing.trimEnd().split("\n")) {
            const name = entry.replace(/^\.\//, "").replace(/\/$/, "");
            if (name === "" || name === ".") continue;
            if (name.startsWith("/") || name.includes("\\") || name.split("/").some(part => part === ".." || part === "." || !part) || files.has(name)) {
                throw new Error("Unsafe or duplicate runtime archive entry: " + entry);
            }
            files.add(name);
        }
        const types = execFileSync("tar", ["-tvzf", archive], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
        if (types.trimEnd().split("\n").some(line => !/^[d-]/.test(line))) {
            throw new Error("Runtime archive must contain only regular files and directories");
        }
        for (const file of ["boot.wasm", "bootloader.js", "thistle.js", "website-config.json", "teto/teto.wasm", "teto/teto-threads.wasm"]) {
            if (!files.has(file)) throw new Error("Missing test-site runtime asset: " + file);
        }
        await mkdir(destination, { recursive: true });
        execFileSync("tar", ["-xzf", archive, "-C", destination], { stdio: "inherit" });
        const config = JSON.parse(await readFile(join(destination, "website-config.json"), "utf8")) as { rootBase: string };
        const root = /^\/dist\/mikuos\/(root-[0-9a-f]{16})\/$/.exec(config.rootBase);
        if (!root) throw new Error("Test-site runtime must contain a versioned local rootBase");
        const manifest = await readFile(join(destination, root[1], "manifest.json"));
        if (createHash("sha256").update(manifest).digest("hex").slice(0, 16) !== root[1].slice(5)) {
            throw new Error("Test-site root manifest fingerprint mismatch");
        }
        console.log("[mikuOS] Verified test-site runtime archive from website " + lock.websiteRevision + "; no kernel compilation.");
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
}
