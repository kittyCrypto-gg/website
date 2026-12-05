import { test } from "node:test";
import assert from "node:assert/strict";
import { r2Response, sdkResponse } from "../scripts/r2-response.mjs";

test("reports only allowlisted R2 XML codes and status", () => {
    for (const code of ["AccessDenied", "SignatureDoesNotMatch", "InvalidAccessKeyId", "XAmzContentSHA256Mismatch"]) {
        assert.deepEqual(r2Response("<?xml version=\"1.0\"?><Error><Code>" + code +
            "</Code><Message>private detail</Message></Error>\n403"), { status: "403", code });
    }
});

test("rejects arbitrary, ambiguous and malformed error content", () => {
    for (const body of [
        "<Error><Code>privateValue</Code></Error>",
        "<Error><Code>AccessDenied</Code><Code>SignatureDoesNotMatch</Code></Error>",
        "<Error><Code>AccessDenied\nprivateValue</Code></Error>",
        "<html><Code>AccessDenied</Code></html>",
        "<Error><Code>AccessDenied</Code>"
    ]) assert.deepEqual(r2Response(body + "\n403"), { status: "403", code: "Unavailable" });
    assert.deepEqual(r2Response("privateValue"), { status: "000", code: "Unavailable" });
});

test("preserves success and missing-object status without exposing content", () => {
    assert.deepEqual(r2Response("\n200"), { status: "200", code: "Unavailable" });
    assert.deepEqual(r2Response("HTTP/2 404\r\n\r\n\n404"), { status: "404", code: "Unavailable" });
});

test("SDK result retains only safe fields and rejects false success", () => {
    assert.deepEqual(sdkResponse('{"method":"PUT","status":403,"code":"SignatureDoesNotMatch","message":"private"}'),
        { method: "PUT", status: 403, code: "SignatureDoesNotMatch", uploaded: false });
    assert.equal(sdkResponse('{"method":"PUT","status":403,"code":"privateValue"}').code, "Unavailable");
    assert.equal(sdkResponse('{"method":"HEAD","status":200,"code":"Verified"}').code, "Unavailable");
    assert.deepEqual(sdkResponse('{"method":"HEAD","status":200,"code":"Verified","uploaded":true}'),
        { method: "HEAD", status: 200, code: "Verified", uploaded: true });
});
