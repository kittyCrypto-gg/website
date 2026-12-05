import { ROUTE_REQUEST, type RouteRequest } from "../routeRequest.ts";

/**
 * Keep the xterm DOM and live mikuOS process while navigating among the
 * site's regular static pages. Page HTML is still served normally to bots,
 * hard reloads and browsers without JavaScript.
 */
const SOFT_PAGES = new Set(["index", "about", "blog", "resources", "guestbook", "chat", "reader"]);

function page(path: string): string | null {
    const normalised = path.replace(/^\/+|\/+$/g, "").replace(/\.html$/, "");
    const name = normalised || "index";
    return SOFT_PAGES.has(name) ? name : null;
}

function destination(anchor: HTMLAnchorElement, event: MouseEvent): URL | null {
    if (event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
    if (anchor.hasAttribute("download") ||
        (anchor.target && anchor.target !== "_self")) return null;
    const url = new URL(anchor.href, location.href);
    if (url.origin !== location.origin || !page(url.pathname)) return null;
    if (!page(location.pathname)) return null;
    if (url.pathname === location.pathname && url.search === location.search) return null;
    return url;
}

/** Preserve the docking placeholder while the managed terminal is floating. */
function terminalDock(root: HTMLElement): Comment | null {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    let node: Node | null = walker.nextNode();
    while (node) {
        if (node instanceof Comment && node.data.includes("window-api:terminal:dock")) {
            return node;
        }
        node = walker.nextNode();
    }
    return null;
}

/** Keep the exact live terminal node or its floating window dock. */
function positionLiveShell(
    current: HTMLElement, shellSlot: Element, liveShell: HTMLElement
): void {
    if (current.contains(liveShell)) {
        shellSlot.replaceWith(liveShell);
        return;
    }
    const placeholder = terminalDock(current);
    if (!placeholder) throw new Error("Floating terminal has no docking placeholder");
    shellSlot.replaceWith(placeholder);
}

export function installSoftNavigation(
    onRoute: () => Promise<void>, beforeRoute: () => Promise<void>,
    ready: Promise<void>
): void {
    let navigating = false;
    let pending: { url: URL; mode: "push" | "replace" | "pop" } | null = null;

    const visit = async (url: URL, mode: "push" | "replace" | "pop"): Promise<void> => {
        if (navigating) { pending = { url, mode }; return; }
        navigating = true;
        try {
            await ready;
            const response = await fetch(url.href, { credentials: "same-origin" });
            if (!response.ok) throw new Error("Page returned HTTP " + response.status);
            const incomingDocument = new DOMParser().parseFromString(
                await response.text(), "text/html");
            const frame = document.querySelector<HTMLElement>(".frame");
            const nextFrame = incomingDocument.querySelector<HTMLElement>(".frame");
            const current = frame?.querySelector<HTMLElement>(".frame-content");
            const next = nextFrame?.querySelector<HTMLElement>(".frame-content");
            const liveShell = document.querySelector<HTMLElement>("#shell-wrapper");
            const liveMenu = current?.querySelector<HTMLElement>("#main-menu");
            if (!frame || !nextFrame || !current || !next || !liveShell || !liveMenu) {
                throw new Error("Destination lacks the shared website shell");
            }
            const replacement = document.importNode(nextFrame, true);
            const replacementContent = replacement.querySelector<HTMLElement>(".frame-content");
            const shellSlot = replacement.querySelector("#shell-wrapper");
            const menuSlot = replacement.querySelector("#main-menu");
            if (!shellSlot || !menuSlot || !replacementContent) throw new Error("Missing destination terminal slot");
            await beforeRoute();
            positionLiveShell(current, shellSlot, liveShell);
            menuSlot.replaceWith(liveMenu);
            replacement.querySelector("#window-api-launcher-terminal")?.remove();
            current.className = replacementContent.className;
            current.replaceChildren(...Array.from(replacementContent.childNodes));
            // Chat also has an outer-frame class and a differently placed footer.
            for (const child of Array.from(frame.childNodes)) {
                if (child !== current) child.remove();
            }
            frame.className = replacement.className;
            for (const child of Array.from(replacement.childNodes)) {
                if (child === replacementContent) continue;
                frame.appendChild(child);
            }
            document.title = incomingDocument.title;
            if (mode === "push") history.pushState({ kcSoft: true }, "", url);
            if (mode === "replace") history.replaceState({ kcSoft: true }, "", url);
            window.scrollTo(0, 0);
            await onRoute();
        } catch (error) {
            // A failed content request must not destroy the running OS.
            console.error("[mikuOS navigation] Unable to load route", error);
        } finally {
            navigating = false;
            const queued = pending;
            pending = null;
            if (queued) void visit(queued.url, queued.mode);
        }
    };

    document.addEventListener("click", (event: MouseEvent) => {
        const anchor = event.target instanceof Element
            ? event.target.closest<HTMLAnchorElement>("a[href]")
            : null;
        if (!anchor) return;
        const url = destination(anchor, event);
        if (!url) return;
        event.preventDefault();
        void visit(url, "push");
    });

    document.addEventListener(ROUTE_REQUEST, (event: Event) => {
        const { url, replace } = (event as CustomEvent<RouteRequest>).detail;
        if (url.origin !== location.origin || !page(url.pathname) || !page(location.pathname)) return;
        event.preventDefault();
        void visit(url, replace ? "replace" : "push");
    });

    window.addEventListener("popstate", () => {
        if (!page(location.pathname)) return;
        void visit(new URL(location.href), "pop");
    });
}
