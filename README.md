# kittycrow.dev - Frontend - ${V7.31011}

Frontend for https://kittycrow.dev.

## Build

    git submodule update --init --recursive
    npm install
    npm run build

The build bundles TypeScript/TSX with esbuild into `dist/`, then generates the root HTML pages from `templates/` using Bun. Templates are not overwritten. Local builds do not create a `site/` output directory.

## Cloudflare Pages deployment

The ordinary build continues to generate flat HTML in the repository root. On
Cloudflare Pages, the deployment step stages only public website assets into
`site/`. The production (`main`) build also hydrates Git LFS files,
archives the complete mikuOS filesystem and uploads one content-addressed
`.tar.gz` object to R2. The archive URL, SHA-256 and size are published at
`/mikuos-manifest.json`. The raw archive remains available at that manifest URL. The browser uses the
native filesystem under the immutable R2 prefix `mikuos/native/root-<fingerprint>/`,
with the native manifest published last. Only runtime, boot assets and website
configuration are staged to Pages. Existing R2 objects are reused when the content
hash matches.

Set the Pages build command to `npm run build` and the output directory to
`site/` in the Pages dashboard. The dashboard is the deployment configuration
source of truth; do not add a root Wrangler Pages configuration, which can
supersede dashboard build variables. Production build variables:
`R2_ENDPOINT`, `R2_BUCKET`, `R2_PUBLIC_URL`, and encrypted secrets
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. Configure the R2 bucket CORS policy
to allow GET and HEAD from the website origin. Git LFS, GNU tar and Python 3 with venv/pip must be available in the Pages
build environment. The production publisher installs the pinned build-only
boto3 SDK in a temporary virtual environment, signs fixed-length streamed
uploads for region auto with path-style addressing, and verifies the stored
length and SHA-256 metadata before publishing the manifest. Only the main/Production deployment has the R2 credentials. The build retrieves the
approved checksum-addressed runtime archive from R2 using `config/mikuos-runtime.json`,
verifies its SHA-256 and extracts it at build time. No kernel compilation or upstream
branch tracking is performed for this release. The production browser uses native
R2 filesystem objects, not the runtime archive. GitHub CI needs no R2 credentials.

## Validate

    npm run validate

Runs the type, nesting, architecture and entry checks, builds the site, then checks the generated pages and routes.

## Backend

- [Server](https://github.com/kittyCrypto-gg/server)
- Endpoints: [`src/config.ts`](src/config.ts)

## License

MIT License (Applies to all code in this repository)

Copyright (c) 2026 Kitty Crow

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so.

---
