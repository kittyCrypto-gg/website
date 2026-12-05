"""Build-only R2 publisher. No credentials or raw service errors are logged."""
import json
import os
import sys

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

ALLOWED_CODES = frozenset({
    "AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch",
    "AuthorizationHeaderMalformed", "InvalidSecurity", "InvalidToken",
    "ExpiredToken", "TokenRefreshRequired", "RequestTimeTooSkewed",
    "RequestExpired", "InvalidRequest", "InvalidArgument", "InvalidDigest",
    "BadDigest", "XAmzContentSHA256Mismatch", "MissingContentLength",
    "EntityTooLarge", "NoSuchBucket", "NoSuchKey", "NotFound",
    "MethodNotAllowed", "NotImplemented", "InternalError",
    "ServiceUnavailable", "SlowDown", "Unauthorized", "Forbidden",
})


def client_for(endpoint, access_key, secret_key):
    return boto3.client(
        "s3", endpoint_url=endpoint, region_name="auto",
        aws_access_key_id=access_key, aws_secret_access_key=secret_key,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path", "payload_signing_enabled": True},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
            retries={"mode": "standard", "total_max_attempts": 4},
            connect_timeout=30, read_timeout=120,
        ),
    )


def failure(method, error):
    if not isinstance(error, ClientError):
        return {"method": method, "status": 0, "code": "TransportFailure"}
    status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0)
    code = error.response.get("Error", {}).get("Code", "")
    if not isinstance(status, int) or not 100 <= status <= 599:
        status = 0
    if not isinstance(code, str) or code not in ALLOWED_CODES:
        code = "Unavailable"
    return {"method": method, "status": status, "code": code}


def publish(client, bucket, key, archive, digest, size, content_type="application/gzip"):
    target = {"Bucket": bucket, "Key": key}
    try:
        existing = client.head_object(**target)
    except Exception as error:
        result = failure("HEAD", error)
        if result["status"] != 404:
            return result
    else:
        return verified(existing, digest, size, False)

    try:
        with open(archive, "rb") as body:
            client.put_object(
                **target, Body=body, ContentLength=size,
                ContentType=content_type,
                CacheControl="public, max-age=31536000, immutable",
                Metadata={"sha256": digest},
            )
    except Exception as error:
        return failure("PUT", error)

    try:
        return verified(client.head_object(**target), digest, size, True)
    except Exception as error:
        return failure("HEAD", error)


def verified(head, digest, size, uploaded):
    if head.get("ContentLength") != size or head.get("Metadata", {}).get("sha256") != digest:
        return {"method": "HEAD", "status": 200, "code": "ObjectVerificationFailed"}
    return {"method": "HEAD", "status": 200, "code": "Verified", "uploaded": uploaded}


def publish_native(client, bucket, plan):
    uploaded = False
    for item in plan:
        result = publish(client, bucket, item["key"], item["path"],
                         item["sha256"], item["bytes"], item["contentType"])
        if result["code"] != "Verified":
            return result
        uploaded = uploaded or result["uploaded"]
    return {"method": "HEAD", "status": 200, "code": "Verified", "uploaded": uploaded}


def main():
    try:
        native = sys.argv[1] == "--native"
        if native:
            _, endpoint, bucket, plan_path = sys.argv[1:]
        else:
            endpoint, bucket, key, archive, digest, size = sys.argv[1:]
        client = client_for(endpoint, os.environ["R2_ACCESS_KEY_ID"], os.environ["R2_SECRET_ACCESS_KEY"])
        try:
            if native:
                with open(plan_path, encoding="utf-8") as plan_file:
                    result = publish_native(client, bucket, json.load(plan_file))
            else:
                result = publish(client, bucket, key, archive, digest, int(size))
        finally:
            client.close()
    except Exception:
        result = {"method": "HEAD", "status": 0, "code": "TransportFailure"}
    print(json.dumps(result))


if __name__ == "__main__":
    main()
