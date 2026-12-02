# Gesher · גשר

English | [עברית](README.he.md)

**The bridge between AI and your devices.**

**In plain words:** today every device has its own app: one for the water heater, one for the AC, one for the solar panels. With Gesher you tell an AI assistant what you want, in your own words, and it takes care of the devices for you, always within safety limits you set.

Think of a good maintenance team in a building. You say "make sure there's hot water tonight, but don't waste electricity," and they handle the rest. Gesher gives the AI that job, and it asks you before it does anything that matters.

**For developers:** an open source [Model Context Protocol](https://modelcontextprotocol.io) server that connects AI assistants (Claude, ChatGPT, Cursor, any MCP client) to the devices actually installed in homes, offices and workplaces: the water heater relay, the AC controller, the solar inverter on the roof, and more. It starts with the brands common in Israel, many of which are sold worldwide.

> "When the solar panels produce more than the house uses, heat the boiler for 45 minutes."
> "It's 28° in the living room — cool it to 24 before I get home."
> "How much did the roof produce today?"

Every vendor has its own app. None of them talk to each other, and none of them talk to AI. This project is the one layer in between: **one connector per vendor, one safety model for all of them, in English and Hebrew.**

---

## Supported devices

| Category | Vendor | Connection | Status |
|---|---|---|---|
| Boiler / relays / lights | **Shelly** Gen2+ (Plus, Pro, Gen3) | Local HTTP RPC | ✅ v0.1 |
| Split AC | **Sensibo** (Sky, Air, Air Pro) | Cloud API v2 | ✅ v0.1 |
| Solar | **SolarEdge** | Monitoring API (read only) | ✅ v0.1 |
| Boiler / heavy loads | **Switcher** (Touch, V2/V4, Mini, plugs) | Local, via the [switcher_webapi](docs/connectors/switcher.md) bridge | ✅ v0.2 · tested on a real Switcher Touch |
| Split AC (any brand with an IR remote) | **Switcher Breeze** | Local, via the same bridge | ✅ v0.2.6 · tested with an Electra AC |
| Central / VRF AC (Tadiran, Electra, Daikin…) | **CoolAutomation** | Cloud REST / local TCP | 🔜 planned |
| Shutters | **Somfy** TaHoma | Overkiz / local developer API | 🔜 planned |
| Solar | Enphase, Sungrow, Huawei | Cloud APIs / Modbus-TCP | 🔜 planned |
| Gates & parking | **PalGate** | Cloud API | 🔜 planned (critical) |
| Locks | Nuki, Yale | Web / bridge API | 🔜 planned (critical) |
| Alarm | RISCO, Visonic | Cloud / IP module | 🔜 planned (critical) |

Want your device here? See [Adding a connector](docs/CONNECTOR_GUIDE.md) — it's one folder and one line of registration.

---

## Safety first

Physical devices are not chat messages. Every call goes through the same pipeline, whatever the vendor:

```mermaid
flowchart LR
  A[AI model] --> B{Loop guard}
  B -- "same call 3x / min" --> X[Blocked]
  B --> C{Permission}
  C -- deny --> H[Tool hidden from model]
  C -- ask --> D[User must confirm]
  C -- allow --> E{Hard limits}
  D --> E
  E -- outside limits --> Y[Refused]
  E --> F[Vendor API]
```

- **Risk levels per tool.** `read` (temperatures, power) is allowed, `write` (switch the boiler, change the AC) asks the user first, `critical` (gates, locks, alarms) is denied by default — and can never be configured to run without confirmation.
- **Hard limits the AI cannot override.** Maximum boiler runtime (enforced with the Shelly's own hardware auto-off timer, so it switches off even if the server dies), allowed AC temperature range.
- **Loop protection.** An agent repeating the same command (relay or compressor cycling) is stopped.
- **Secrets stay out of the model.** API keys come from environment variables and are redacted from every error message.
- **Plans are visible.** Each confirmation tells the user exactly which device and which values will change.
- **Honest state.** Every status says where its on/off comes from: `measured` (the device switches or meters the power), `reported` (the appliance reports itself) or `assumed` (the last infrared command). The AI never presents an assumption as fact.
- **No switching by memory.** Infrared AC controllers (Breeze, Sensibo) send the full state with every command. A settings change must say explicitly whether the AC is on or off, so "set it to 22" can never switch it off because of an outdated memory.

---

## Languages

Bilingual from day one: **English and Hebrew**. Tool titles, confirmations, safety messages and errors appear in the language you choose (`"language": "he"` in the config). All text lives in one file per language (`locales/<lang>/messages.tsv`), checked automatically for missing keys, placeholders and gender-neutral Hebrew. Details: [docs/I18N.md](docs/I18N.md).

---

## Quick start

**On Windows?** Follow the step-by-step guide: [docs/RUN-WINDOWS.md](docs/RUN-WINDOWS.md) (Docker, finding the device, firewall, Claude Desktop, troubleshooting).

Requires Node.js 20+.

```bash
git clone https://github.com/<owner>/gesher.git
cd gesher
npm ci
npm run build
cp config.example.json config.json   # edit devices, IPs, limits
```

Add it to Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "gesher": {
      "command": "node",
      "args": ["/path/to/gesher/dist/src/index.js"],
      "env": {
        "GESHER_CONFIG": "/path/to/gesher/config.json",
        "SENSIBO_API_KEY": "…",
        "SOLAREDGE_API_KEY": "…",
        "SOLAREDGE_SITE_ID": "…"
      }
    }
  }
}
```

Only connectors that have a section in `config.json` are enabled. Shelly is reached on your local network, so the server must run on a machine in the same network as the device.

### Naming devices: sites, rooms, aliases

Every device can have a `site`, a `room` and `aliases`, in any language. The AI then understands requests like *"turn on the AC in my office in Haifa"* or *"close the shutters in meeting room 4 in Tel Aviv"*:

```json
{ "id": "haifa-ac", "name": "מזגן משרד", "aliases": ["office AC", "המזגן במשרד"], "site": "Haifa office", "room": "My office", … }
```

`gesher_list_devices` lists every device of every brand by site and room. Every tool accepts a device's id, name or alias. **Names, aliases and ids must be unique across all your devices**, every brand included: Gesher refuses to start with a duplicate and names it.

### Configuration

```jsonc
{
  "language": "he",                                                   // "en" (default) or "he"
  "limits": { "boilerMaxMinutes": 90, "acMinTempC": 16, "acMaxTempC": 30 },
  "policy": { "sensibo_*": "allow", "shelly_set_switch": "ask" },  // pattern -> allow | ask | deny
  "connectors": {
    "shelly":    { "devices": [{ "id": "boiler", "name": "Dud shemesh", "host": "192.168.1.50", "role": "boiler" }] },
    "sensibo":   { "apiKey": "${SENSIBO_API_KEY}" },
    "solaredge": { "apiKey": "${SOLAREDGE_API_KEY}", "siteId": "${SOLAREDGE_SITE_ID}" },
    "switcher":  { "bridgeUrl": "http://192.168.1.10:8000",
                   "devices": [{ "id": "dud", "name": "Dud shemesh", "type": "touch", "deviceId": "a1b2c3", "ip": "192.168.1.60", "role": "boiler" }] }
  }
}
```

Switcher setup (bridge, finding device ids): [docs/connectors/switcher.md](docs/connectors/switcher.md).

---

## Tools (v0.2)

When only one device of a brand is configured, `device` can be left out ("what's the boiler doing?").

| Tool | Risk | What it does |
|---|---|---|
| `gesher_list_devices` | read | Every device of every brand, by site and room, with aliases; filters: site, room, kind |
| `shelly_list_devices` | read | Configured relays and their role |
| `shelly_get_status` | read | On/off, live watts, voltage, energy |
| `shelly_set_switch` | write | On/off with automatic hardware off-timer |
| `sensibo_list_acs` | read | All ACs, state, room temperature and humidity |
| `sensibo_set_ac` | write | On/off, mode, target temperature, fan |
| `solaredge_power_now` | read | Live solar production, consumption, grid, surplus |
| `solaredge_overview` | read | Energy today / month / year / lifetime |
| `switcher_list_devices` | read | Configured Switcher devices |
| `switcher_get_status` | read | On/off, watts, amps, time left |
| `switcher_set_power` | write | On with Switcher's own auto-off timer, or off |
| `switcher_list_schedules` | read | Schedules stored on the device |
| `switcher_create_schedule` | write | Store a schedule on the device: once by default ("tomorrow 06:00"; 45 min unless told otherwise), repeating only when asked; runs even when Gesher is off |
| `switcher_delete_schedule` | write | Remove a stored schedule |
| `switcher_ac_get_status` | read | Breeze AC: on/off, mode, room and target °C, fan, swing |
| `switcher_ac_set` | write | Breeze AC: on/off, mode, target °C (within limits), fan, swing |

---

## Architecture

```
src/
  core/          types, permission policy + loop guard, config, i18n, http helper
  connectors/
    index.ts     registry: one line per vendor
    shelly/      one folder per vendor, self-contained
    sensibo/
    solaredge/
    switcher/
  server.ts      wraps every connector tool in the safety pipeline
  index.ts       stdio entry point
locales/
  en/messages.tsv   all English text (source)
  he/messages.tsv   all Hebrew text
docs/            I18N, Hebrew style guide, connector guide, per-vendor setup
test/            end-to-end and translation tests with mocked vendor APIs (no devices needed)
```

Design rules: connectors only translate between a vendor API and simple tools; all safety decisions live in `core/` so they are the same for every vendor; all text lives in `locales/`; every connector is testable without hardware.

---

## Device panel

Ask your AI to "open the Gesher panel". Clients that support MCP Apps (Claude, ChatGPT, VS Code, Goose) show one clean view of every device by site and room, with on/off buttons.

- **How sure is the state?** A solid dot means measured on the device; a dashed ring means *assumed* (the last infrared command, which the AC can't confirm).
- **Same rules as the AI.** Every click goes through the normal Gesher tools: confirmation, safety limits, policy and the loop guard all apply. Devices you can't read are not shown; buttons you may not use are not shown.
- English and Hebrew (right-to-left); follows the client's light or dark theme. Works without internet access from the panel itself.

## Provider specs

Each provider gets a spec with real recorded answers and contract tests, so updates don't break what works (Switcher done, others next): [docs/providers](docs/providers/README.md).

## Roadmap

1. **v0.1** — Shelly, Sensibo, SolarEdge, safety pipeline ✅
2. **v0.2** — Switcher, English + Hebrew ✅ · v0.2.1: first real-device test, Windows guide, device optional when only one is configured · v0.2.2: Switcher schedules · v0.2.3: schedules verified on a real device; bridge time zone · v0.2.4: once by default (also for tomorrow), default duration 45 min · v0.2.6: Switcher Breeze AC · v0.2.7: honest state (`state_source`), no AC switching by memory · v0.2.8: device names, aliases, sites and rooms
3. **v0.3** — CoolAutomation; solar-surplus water heater routine as a ready-made prompt; remote (Streamable HTTP) transport with authentication; Somfy, Enphase
4. **v0.4** — Critical-category connectors (PalGate, locks, alarms) with mandatory confirmation and audit log
5. **Hosted version** — for people who don't want to run a server: managed credentials, multi-site, users and permissions ([design](docs/design/PERMISSIONS.md)), WhatsApp interface

---

## Works with code-executing agents (Code Mode)

Gesher is a standard MCP server, so agents that turn MCP tools into a code API (e.g. Cloudflare's Code Mode) can use it as is: one script can, for example, turn off every AC in a site. Tool descriptions become the documentation those agents read, so they are kept precise. Safety rules still apply to every call.

## Contributing

Contributions are welcome, especially connectors and Hebrew reviews. Read [CONTRIBUTING.md](CONTRIBUTING.md), [docs/CONNECTOR_GUIDE.md](docs/CONNECTOR_GUIDE.md) and, for AI-assisted work, [AGENTS.md](AGENTS.md). Please open an issue first to claim a vendor so two people don't build the same connector.

## Disclaimer

This software controls physical equipment, including high-load electrical devices. Use it at your own risk, keep the safety limits conservative, and never use it as the only protection for safety-critical systems. Not affiliated with any of the vendors listed.

## License

[Apache 2.0](LICENSE) © Yonatan Langer
