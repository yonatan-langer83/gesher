# Deploying the Hugging Face Space

The Space (`yonatan-langer/gesher`, Docker) contains only `README.md` and `Dockerfile` from this folder. The Dockerfile installs the published npm package, so release first (`npm run bump`, tag), then update the Space:

- set `GESHER_VERSION` in the Dockerfile to the new version (or keep `latest` and use *Factory rebuild* in the Space settings);
- upload the two files to the Space.

Check: `https://yonatan-langer-gesher.hf.space/health` answers `{"ok":true,…}`.
