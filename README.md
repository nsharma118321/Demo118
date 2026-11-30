# Rich Strategy Lab

Rich is a Cloudflare Worker application hosted on ChatGPT Sites. It provides synthetic strategy research, historical ZIP uploads and backtests, validation, and paper trading.

## Build and verify

Use Node.js 24 for the build and the checks that use `node:sqlite`. The build has no package dependencies.

```sh
npm run build
npm run validate
```

The build packages the frontend and backend modules from `worker/` into `dist/server/index.js` and copies the hosting manifest to `dist/.openai/hosting.json`. The generated `dist/` directory is ignored by Git. The shell entry point `scripts/build.sh` runs the same build.

Run the repository checks from the project root:

```sh
for check in scripts/check-*.mjs; do node "$check" || exit 1; done
python3 scripts/check-workbook.py
```

## Hosting and data

The manifest identifies the existing Rich Site and declares the D1 database binding (`DB`), R2 archive binding (`BUCKET`), and MCP capability. The database schema lives in `drizzle/`; apply the numbered migrations in order when provisioning a fresh database. Historical uploads and saved results live in the hosted storage.

Set `RICH_ARCHIVE_DELETE_PASSWORD` in the hosting environment to enable password-protected archive deletion. `RICH_GUEST_KEY` is the shared secret for the existing PandaMami guest connection. The PandaMami route itself is managed in a separate Site project. See [CHECKER.md](CHECKER.md) for checker operations.
