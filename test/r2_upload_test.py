import hashlib
import hmac
import http.server
import pathlib
import re
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
from r2_upload import client_for, publish, publish_native
from unittest.mock import patch

PAYLOAD = b"archive fixture" * 10000
DIGEST = hashlib.sha256(PAYLOAD).hexdigest()
KEY = "mikuos/" + DIGEST + ".tar.gz"


def sign(key, value):
    return hmac.new(key, value.encode(), hashlib.sha256).digest()


class S3(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def check_signature(self, digest):
        auth = self.headers["Authorization"]
        date = self.headers["x-amz-date"]
        scope = date[:8] + "/auto/s3/aws4_request"
        names = re.search(r"SignedHeaders=([^, ]+)", auth)[1]
        headers = "".join(n + ":" + " ".join(self.headers[n].split()) + "\n" for n in names.split(";"))
        canonical = "\n".join([self.command, self.path, "", headers, names, digest])
        string_to_sign = "\n".join(["AWS4-HMAC-SHA256", date, scope, hashlib.sha256(canonical.encode()).hexdigest()])
        signing_key = sign(sign(sign(sign(b"AWS4fixture-secret", date[:8]), "auto"), "s3"), "aws4_request")
        self.server.assertions.append(self.path == "/mikuos/" + KEY)
        self.server.assertions.append("Credential=fixture-key/" + scope in auth)
        self.server.assertions.append(hmac.compare_digest(sign(signing_key, string_to_sign).hex(), re.search(r"Signature=([a-f0-9]+)", auth)[1]))
        self.server.assertions.append(self.headers["x-amz-content-sha256"] == digest)

    def do_HEAD(self):
        self.check_signature(hashlib.sha256(b"").hexdigest())
        self.server.methods.append("HEAD")
        self.send_response(200 if self.server.stored else 404)
        if self.server.stored:
            self.send_header("Content-Length", str(len(PAYLOAD)))
            self.send_header("x-amz-meta-sha256", DIGEST)
        self.end_headers()

    def do_PUT(self):
        self.server.methods.append("PUT")
        body = self.rfile.read(int(self.headers["Content-Length"]))
        self.check_signature(hashlib.sha256(body).hexdigest())
        self.server.assertions.extend([
            body == PAYLOAD,
            self.headers["Content-Length"] == str(len(PAYLOAD)),
            self.headers["Content-Type"] == "application/gzip",
            self.headers["Cache-Control"] == "public, max-age=31536000, immutable",
            self.headers["x-amz-meta-sha256"] == DIGEST,
            self.headers.get("Transfer-Encoding") is None,
            self.headers.get("x-amz-trailer") is None,
        ])
        if self.server.error_code:
            data = ("<Error><Code>" + self.server.error_code + "</Code><Message>private fixture</Message></Error>").encode()
            self.send_response(403)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        self.server.stored = True
        self.send_response(200)
        self.end_headers()


class UploadTest(unittest.TestCase):
    def setUp(self):
        self.server = http.server.HTTPServer(("127.0.0.1", 0), S3)
        self.server.stored = False
        self.server.error_code = None
        self.server.assertions = []
        self.server.methods = []
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.client = client_for("http://127.0.0.1:" + str(self.server.server_port), "fixture-key", "fixture-secret")
        self.temp = tempfile.TemporaryDirectory()
        self.archive = pathlib.Path(self.temp.name) / "archive.tar.gz"
        self.archive.write_bytes(PAYLOAD)

    def tearDown(self):
        self.client.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def publish(self):
        return publish(self.client, "mikuos", KEY, self.archive, DIGEST, len(PAYLOAD))

    def test_signed_upload_and_idempotency(self):
        self.assertEqual(self.publish(), {"method": "HEAD", "status": 200, "code": "Verified", "uploaded": True})
        self.assertEqual(self.publish(), {"method": "HEAD", "status": 200, "code": "Verified", "uploaded": False})
        self.assertEqual(self.server.methods, ["HEAD", "PUT", "HEAD", "HEAD"])
        self.assertTrue(all(self.server.assertions))

    def test_sanitised_service_error(self):
        self.server.error_code = "SignatureDoesNotMatch"
        self.assertEqual(self.publish(), {"method": "PUT", "status": 403, "code": "SignatureDoesNotMatch"})
        self.server.error_code = "privateFixture"
        self.assertEqual(self.publish(), {"method": "PUT", "status": 403, "code": "Unavailable"})
        self.assertTrue(all(self.server.assertions))

    def test_wrong_existing_length_fails_closed(self):
        self.server.stored = True
        result = publish(self.client, "mikuos", KEY, self.archive, DIGEST, len(PAYLOAD) + 1)
        self.assertEqual(result, {"method": "HEAD", "status": 200, "code": "ObjectVerificationFailed"})
        self.assertEqual(self.server.methods, ["HEAD"])


class NativePlanTest(unittest.TestCase):
    def test_manifest_last(self):
        entries = [
            {"key": "root/core.gz", "path": "core", "sha256": "a", "bytes": 1, "contentType": "application/gzip"},
            {"key": "root/manifest.json", "path": "manifest", "sha256": "b", "bytes": 2, "contentType": "application/json"},
        ]
        with patch("r2_upload.publish", return_value={"method": "HEAD", "status": 200, "code": "Verified", "uploaded": True}) as call:
            result = publish_native(None, "bucket", entries)
        self.assertEqual(result["code"], "Verified")
        self.assertEqual([args.args[2] for args in call.call_args_list], ["root/core.gz", "root/manifest.json"])
        self.assertEqual(call.call_args_list[-1].args[-1], "application/json")
        with patch("r2_upload.publish", return_value={"method": "PUT", "status": 403, "code": "AccessDenied"}) as call:
            self.assertEqual(publish_native(None, "bucket", entries)["code"], "AccessDenied")
        self.assertEqual(call.call_count, 1)


if __name__ == "__main__":
    unittest.main()
