---
title: Gesher
emoji: 🌉
colorFrom: green
colorTo: gray
sdk: docker
app_port: 7860
pinned: true
license: apache-2.0
short_description: Try an AI-to-home-devices bridge in a virtual home
tags:
  - mcp
  - mcp-server
  - smart-home
  - hebrew
---

# Gesher · גשר

**The bridge between AI assistants and real home devices**: water heaters, ACs, lights and solar, starting with the brands in Israeli homes. English and Hebrew.

This Space is a **virtual home**. The devices are simulated, but every click and every rule is the real Gesher: confirmation before changes, the device's own off-timer, hard limits, and an honest state (measured, reported or assumed).

- **Try it:** open the App tab. Add `?lang=he` for Hebrew.
- **Connect your own AI:** add `https://yonatan-langer-gesher.hf.space/mcp` as a remote MCP server (connector). Each connection gets its own home.
- **Your real devices:** `npx gesher setup` ([GitHub](https://github.com/yonatan-langer83/gesher)).

## Build it with us

Own a device? [Test it in 15 minutes](https://github.com/yonatan-langer83/gesher/blob/main/docs/TESTING.md). Know a brand's API? [Onboard it](https://github.com/yonatan-langer83/gesher/blob/main/docs/ONBOARDING.md). Speak another language? Add it. Work at a device maker? Let's talk.

Nothing is stored: each virtual home lives in memory and disappears after 30 minutes without use.
