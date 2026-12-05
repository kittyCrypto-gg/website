import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { sdkResponse } from "./r2-response.mjs";

const output = "site";
const rootfs = "mikuOS";
const stageOnly = process.argv.includes("--stage-only");
const cloudflare = process.env.CF_PAGES === "1";
const production = process.env.CF_PAGES_BRANCH === "main";
const pages = ["index", "about", "blog", "chat", "crtTest", "guestbook", "reader", "resources"];
const publicAssets = ["data", "design", "dist", "images", "styles", "ui", "favicon.ico", "manifest.json", "robots.txt"];
const maximumAssetSize = 25 * 1024 * 1024;

function run(command: string, args: string[]): string {
    const result = spawnSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    if (result.error || result.status !== 0) {
        throw new Error(command + " failed: " + (result.error?.message ?? String(result.status)));
    }
    return result.stdout;
}

function required(name: string): string {
    const value = process.env[name]?.trim();
    if (!value) throw new Error("Missing Pages build variable: " + name);
    return value;
}

function httpsOrigin(name: string): string {
    const url = new URL(required(name));
    if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
        throw new Error(name + " must be an HTTPS origin without a path");
    }
    return url.origin;
}

async function hashFile(path: string): Promise<string> {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest("hex");
}

async function validateAssets(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            await validateAssets(path);
            continue;
        }
        if (!entry.isFile()) throw new Error("Unsupported Pages asset: " + path);
        if ((await lstat(path)).size > maximumAssetSize) throw new Error("Pages asset exceeds 25 MiB: " + path);
    }
}

async function stageWebsite(): Promise<void> {
    await rm(output, { recursive: true, force: true });
    await mkdir(output, { recursive: true });
    for (const path of [...pages.map(name => name + ".html"), ...publicAssets]) {
        await cp(path, join(output, path), { recursive: true, filter: (source) => {
            const child = relative(resolve("dist/mikuos"), resolve(source)).replaceAll("\\", "/");
            return !/^root(?:-[0-9a-f]{16})?(?:\/|$)/.test(child);
        } });
    }
    // Neither source trees nor the original mikuOS filesystem are public Pages assets.
    await validateAssets(output);
    console.log("[pages-deploy] Staged website in " + output);
}

async function lfsPointers(): Promise<string[]> {
    const files = run("git", ["ls-files", "-z", "--", rootfs]).split("\0").filter(Boolean);
    const pointers: string[] = [];
    for (const path of files) {
        const info = await lstat(path);
        if (!info.isFile() || info.size > 1024) continue;
        const content = await readFile(path, "utf8");
        if (content.startsWith("version https://git-lfs.github.com/spec/v1\n")) pointers.push(path);
    }
    return pointers;
}

async function hydrateFilesystem(): Promise<void> {
    const pointers = await lfsPointers();
    if (pointers.length === 0) return;
    console.log("[pages-deploy] Hydrating " + pointers.length + " Git LFS objects");
    run("git", ["lfs", "pull", "--include=mikuOS/**", "--exclude="]);
    if ((await lfsPointers()).length !== 0) throw new Error("mikuOS still contains unresolved Git LFS pointers");
}

function installSdk(temporary: string): string {
    const venv = join(temporary, "sdk");
    const env = { ...process.env };
    delete env.R2_ACCESS_KEY_ID;
    delete env.R2_SECRET_ACCESS_KEY;
    const create = spawnSync("python3", ["-m", "venv", venv], { env, stdio: "ignore" });
    if (create.error || create.status !== 0) throw new Error("R2 SDK virtual environment creation failed");
    const python = join(venv, "bin", "python");
    const install = spawnSync(python, ["-m", "pip", "--isolated", "--disable-pip-version-check",
        "install", "--no-input", "-r", "scripts/r2-requirements.txt"], { env, stdio: "ignore" });
    if (install.error || install.status !== 0) throw new Error("R2 SDK dependency installation failed");
    return python;
}

function publishWithSdk(python: string, endpoint: string, bucket: string, key: string,
    archive: string, digest: string, bytes: number): void {
    required("R2_ACCESS_KEY_ID");
    required("R2_SECRET_ACCESS_KEY");
    const result = spawnSync(python, ["scripts/r2_upload.py", endpoint, bucket, key,
        archive, digest, String(bytes)], {
        encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1024 * 1024
    });
    if (result.error || result.status !== 0) throw new Error("R2 SDK execution failed");
    const response = sdkResponse(result.stdout);
    if (response.status !== 200 || response.code !== "Verified") {
        throw new Error("R2 " + response.method + " HTTP " + response.status + " Code: " + response.code);
    }
    console.log(response.uploaded ? "[pages-deploy] R2 upload verified" : "[pages-deploy] Existing R2 object verified");
}

async function publishFilesystem(): Promise<void> {
    const endpoint = httpsOrigin("R2_ENDPOINT");
    const publicOrigin = httpsOrigin("R2_PUBLIC_URL");
    const bucket = required("R2_BUCKET");
    if (!/^[a-z0-9][a-z0-9-]+[a-z0-9]$/.test(bucket)) throw new Error("Invalid R2 bucket name");
    console.log("[pages-deploy] Preparing production R2 publication");
    await hydrateFilesystem();
    const temporary = await mkdtemp(join(tmpdir(), "mikuos-r2-"));
    try {
        const archive = join(temporary, "mikuos.tar.gz");
        // Keep all filesystem entries, permissions and symlinks; do not dereference links.
        // Canonical metadata makes identical trees yield identical archive hashes.
        run("tar", ["--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner",
            "--format=gnu", "-czf", archive, "-C", rootfs, "."]);
        console.log("[pages-deploy] Filesystem archive created");
        const digest = await hashFile(archive);
        const bytes = (await lstat(archive)).size;
        const key = "mikuos/" + digest + ".tar.gz";
        console.log("[pages-deploy] Preparing pinned R2 SDK");
        const python = installSdk(temporary);
        console.log("[pages-deploy] Publishing or reusing R2 object " + key);
        publishWithSdk(python, endpoint, bucket, key, archive, digest, bytes);
        const manifest = { version: 1, url: publicOrigin + "/" + key, sha256: digest, bytes, format: "tar.gz" };
        await writeFile(join(output, "mikuos-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
        console.log("[pages-deploy] Published mikuOS archive: " + manifest.url + " (" + bytes + " bytes)");
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
}


async function nativeRoot(): Promise<{ config: Record<string, unknown>; name: string; directory: string }> {
    const config = JSON.parse(await readFile("dist/mikuos/website-config.json", "utf8")) as Record<string, unknown>;
    if (typeof config.rootBase !== "string") throw new Error("Missing native rootBase");
    const match = /^\/dist\/mikuos\/(root-[0-9a-f]{16})\/$/.exec(config.rootBase);
    if (!match) throw new Error("Invalid local native rootBase");
    const name = match[1];
    const directory = resolve("dist/mikuos", name);
    if ((await hashFile(join(directory, "manifest.json"))).slice(0, 16) !== name.slice(5)) {
        throw new Error("Native root manifest fingerprint mismatch");
    }
    return { config, name, directory };
}

async function publishNativeRoot(): Promise<void> {
    const { config, name, directory } = await nativeRoot();
    const publicOrigin = httpsOrigin("R2_PUBLIC_URL");
    if (publicOrigin !== "https://assets.kittycrow.dev") throw new Error("Unexpected native root public origin");
    const endpoint = httpsOrigin("R2_ENDPOINT");
    const bucket = required("R2_BUCKET");
    required("R2_ACCESS_KEY_ID");
    required("R2_SECRET_ACCESS_KEY");
    const prefix = "mikuos/native/" + name + "/";
    const manifestPath = join(directory, "manifest.json");
    const native = JSON.parse(await readFile(manifestPath, "utf8")) as {
        core: { path: string }; entries: Array<{ ref?: { kind: string; path?: string } }>;
    };
    const paths = new Set([native.core.path]);
    for (const entry of native.entries) {
        if (entry.ref?.kind === "blob" && entry.ref.path) paths.add(entry.ref.path);
    }
    // Publish the manifest last, after every referenced object is verified.
    const files = [...paths].sort();
    files.push("manifest.json");
    const plan = [];
    for (const file of files) {
        if (!/^(?:manifest\.json|core\.gz|blob\/[0-9]+\.gz)$/.test(file)) throw new Error("Invalid native asset path");
        const source = join(directory, file);
        const info = await lstat(source);
        if (!info.isFile()) throw new Error("Invalid native asset");
        plan.push({ key: prefix + file, path: source, sha256: await hashFile(source),
            bytes: info.size, contentType: file === "manifest.json" ? "application/json" : "application/gzip" });
    }
    const temporary = await mkdtemp(join(tmpdir(), "mikuos-native-r2-"));
    try {
        const planPath = join(temporary, "plan.json");
        await writeFile(planPath, JSON.stringify(plan));
        const python = installSdk(temporary);
        const result = spawnSync(python, ["scripts/r2_upload.py", "--native", endpoint, bucket, planPath], {
            encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1024 * 1024
        });
        if (result.error || result.status !== 0) throw new Error("Native R2 SDK execution failed");
        const response = sdkResponse(result.stdout);
        if (response.status !== 200 || response.code !== "Verified") {
            throw new Error("Native R2 " + response.method + " HTTP " + response.status + " Code: " + response.code);
        }
        config.rootBase = publicOrigin + "/" + prefix;
        await writeFile(join(output, "dist/mikuos/website-config.json"), JSON.stringify(config, null, 2) + "\n");
        console.log("[pages-deploy] Verified native R2 root " + name + " (" + files.length + " objects)");
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
}

if (cloudflare && !production && !stageOnly) {
    throw new Error("R2 publication is supported only by the main/Production Pages build");
}

if (cloudflare || stageOnly) {
    console.log("[pages-deploy] Starting asset staging (branch: " + (process.env.CF_PAGES_BRANCH ?? "local") + ")");
    if (cloudflare && production && !stageOnly) {
        run("npm", ["run", "check:mikuos"]);
        run("npm", ["run", "check:terminal-mikuos"]);
    }
    await stageWebsite();
    if (cloudflare && !stageOnly) {
        await publishNativeRoot();
        if (production) await publishFilesystem();
    } else console.log("[pages-deploy] Non-production staging: native roots excluded, R2 upload skipped");
}
