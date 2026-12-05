const allowedCodes = new Set([
    "AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch",
    "AuthorizationHeaderMalformed", "InvalidSecurity", "InvalidToken",
    "ExpiredToken", "TokenRefreshRequired", "RequestTimeTooSkewed",
    "RequestExpired", "InvalidRequest", "InvalidArgument",
    "InvalidDigest", "BadDigest", "XAmzContentSHA256Mismatch",
    "MissingContentLength", "EntityTooLarge", "NoSuchBucket",
    "NoSuchKey", "MethodNotAllowed", "NotImplemented", "InternalError",
    "ServiceUnavailable", "SlowDown", "Unauthorized", "Forbidden"
]);

export function r2Response(stdout: string): { status: string; code: string } {
    // curl writes the HTTP status as the final newline-delimited field.
    const suffix = /\n([0-9]{3})$/.exec(stdout);
    if (!suffix) return { status: "000", code: "Unavailable" };
    const status = suffix[1];
    if (status === "200") return { status, code: "Unavailable" };
    const body = stdout.slice(0, suffix.index);
    const error = /^\s*(?:<\?xml[^>]*\?>\s*)?<Error(?:\s[^>]*)?>([\s\S]*?)<\/Error>\s*$/.exec(body);
    const codes = error ? [...error[1].matchAll(/<Code>([A-Za-z0-9]{1,64})<\/Code>/g)] : [];
    const candidate = codes.length === 1 ? codes[0][1] : "";
    return { status, code: allowedCodes.has(candidate) ? candidate : "Unavailable" };
}

export function sdkResponse(stdout: string): { method: string; status: number; code: string; uploaded: boolean } {
    const invalid = { method: "HEAD", status: 0, code: "Unavailable", uploaded: false };
    try {
        const value = JSON.parse(stdout) as Record<string, unknown> | null;
        if (!value || (value.method !== "HEAD" && value.method !== "PUT")) return invalid;
        if (typeof value.status !== "number" || !Number.isInteger(value.status) ||
            (value.status !== 0 && (value.status < 100 || value.status > 599))) return invalid;
        const extras = ["Verified", "ObjectVerificationFailed", "TransportFailure", "NotFound"];
        const code = typeof value.code === "string" && (allowedCodes.has(value.code) || extras.includes(value.code))
            ? value.code : "Unavailable";
        if (code === "Verified" && (value.method !== "HEAD" || value.status !== 200 ||
            typeof value.uploaded !== "boolean")) return invalid;
        return { method: value.method, status: value.status, code, uploaded: value.uploaded === true };
    } catch {
        return invalid;
    }
}
