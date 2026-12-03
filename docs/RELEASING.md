# Releasing (maintainers)

One version everywhere: `package.json`, `package-lock.json`, `server.json` (MCP Registry) and `VERSION` in `src/server.ts`. A test fails if they differ.

## Every release

```bash
npm run bump 0.4.1        # updates every version field
npm test
git commit -am "v0.4.1: …"
git push
git tag v0.4.1 && git push origin v0.4.1
```

The tag starts `.github/workflows/release.yml`, which:
1. runs the tests and checks the tag matches the version;
2. publishes to npm (trusted publishing: no token in the repo);
3. publishes to the official MCP Registry (GitHub sign-in, no token);
4. builds `gesher-<version>.mcpb` (the one-click Claude Desktop extension) and attaches it to a GitHub release.

## One-time setup (done once by the npm account owner)

1. **First publish by hand** (the package must exist before npm can trust the workflow):
   ```bash
   npm login              # opens the browser; sign in to npmjs.com
   npm publish --access public
   ```
   `prepublishOnly` runs the tests first.
2. On npmjs.com → package **gesher** → Settings → **Trusted Publisher** → GitHub Actions: user `yonatan-langer83`, repository `gesher`, workflow file `release.yml`. Allow `npm publish`.
3. Push the tag for that version (`git tag v0.4.0 && git push origin v0.4.0`): npm is skipped (already published), the MCP Registry entry and the GitHub release with the extension are created.

From then on, every tag publishes everywhere with no tokens.

## Check

- npm: `npm view gesher version`
- MCP Registry: `https://registry.modelcontextprotocol.io/v0/servers?search=io.github.yonatan-langer83/gesher`
- Extension: the release page lists `gesher-<version>.mcpb`
