# Test Gesher on your device

English | [עברית](TESTING.he.md)

Gesher can only promise what someone has tried on a real device. If you own a supported device, about 15 minutes of your time makes it work better for everyone, and your name goes into the provider's passport as "tested by" (only if you want).

## What you need

- A computer on the same network as the device (Windows, macOS or Linux) and [Node.js](https://nodejs.org) 22 or newer.
- **Shelly:** nothing else. **Sensibo, SolarEdge:** your API key (and SolarEdge site id). **Switcher:** also [Docker Desktop](https://www.docker.com/products/docker-desktop/), for the community bridge.
- Claude Desktop (or another MCP client), and about 15 minutes. Comfortable copying a command into a terminal? That's enough; ask in the issue if you get stuck.

## 1. Set it up

Follow the [Quick start](../README.md#quick-start) and add your device to `config.json`.

## 2. Record your device's answers (read-only)

These commands only **read**: nothing is switched or changed. Ids, IP addresses, MAC addresses and keys are removed before saving.

| Provider | Command |
|---|---|
| Switcher | `npm run capture:switcher` |
| Shelly | `npm run capture:shelly` |

The files land in `providers/<provider>/fixtures/captured/`. Open them and check that nothing personal is left.

## 3. Try the actions

In your AI client (Claude Desktop, for example), try:

- "What's the state of <device>?"
- "Turn on <device> for 10 minutes", then "turn it off". You'll be asked to confirm.
- "Show me <device>'s schedules", "add one tomorrow at 06:00", "delete it" (if the device stores schedules).
- "Open the Gesher panel".

Note what worked, what didn't, and anything surprising.

## 4. Send the report

Open a **[Device test report](https://github.com/yonatan-langer83/gesher/issues/new?template=device-report.md)** on GitHub, fill in the table and attach the recorded files.

What happens next: your answers become permanent tests, so the device keeps working with every future change, even for people who don't own it. Every surprise you found becomes a row in the provider's knowledge file, with a test.

## Safety while testing

- Water heaters always switch off by their own timer; Gesher's limit is 90 minutes unless you set less.
- Test ACs only when someone can see the AC: infrared commands can't be confirmed.
- Never send passwords, tokens or keys in a report.
