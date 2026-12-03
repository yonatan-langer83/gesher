# Deploying the Hugging Face Space

The Space `yonatan-langer/gesher` is a free **static** Space: Gesher runs in the visitor's browser.

- `npm run build` also builds the browser demo (`ui/demo-static.js`), which ships in the npm package.
- `build/space/index.html` loads it from jsDelivr for that exact version
  (`https://cdn.jsdelivr.net/npm/gesher@<version>/ui/demo-static.js`), so the Space only holds
  `index.html` and `README.md`.

After a release: run `npm run build`, upload `build/space/index.html` and `build/space/README.md` to the Space.

`space/Dockerfile` is the server version (with a remote MCP endpoint at /mcp). It needs a paid Space (PRO) and is kept for later.
