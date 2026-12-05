/** Bridge programmatic navigation to the shared router without importing it. */
export const ROUTE_REQUEST = "kc:soft-route-request";
export type RouteRequest = Readonly<{ url: URL; replace: boolean }>;

export function navigateInternal(url: URL, replace = false): void {
    const request = new CustomEvent<RouteRequest>(ROUTE_REQUEST, {
        cancelable: true, detail: { url, replace }
    });
    if (!document.dispatchEvent(request)) return;
    if (replace) { location.replace(url.href); return; }
    location.assign(url.href);
}
