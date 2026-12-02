# il-home-mcp

**Talk to your home and office in plain language — safely.**
An open source [Model Context Protocol](https://modelcontextprotocol.io) server that connects AI assistants (Claude, ChatGPT, Cursor, any MCP client) to the smart devices actually installed in Israeli homes and businesses: the dud shemesh relay, the Sensibo on the split AC, the SolarEdge inverter on the roof, and more.

> "When the solar panels produce more than the house uses, heat the boiler for 45 minutes."
> "It's 28° in the living room — cool it to 24 before I get home."
> "How much did the roof produce today?"

Every vendor has its own app. None of them talk to each other, and none of them talk to AI. `il-home-mcp` is the one layer in between: **one connector per vendor, one safety model for all of them.**

---

## Supported devices

| Category | Vendor | Connection | Status |
|---|---|---|---|
| Boiler / relays / lights | **Shelly** Gen2+ (Plus, Pro, Gen3) | Local HTTP RPC | ✅ v0.1 |
| Split AC | **Sensibo** (Sky, Air, Air Pro) | Cloud API v2 | ✅ v0.1 |
| Solar | **SolarEdge** | Monitoring API (read only) | ✅ v0.1 |
| Boiler / heavy loads | **Switcher** | Local protocol (community documented) | 🔜 next |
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

---

## Quick start

Requires Node.js 20+.

```bash
git clone https://github.com/<owner>/il-home-mcp.git
cd il-home-mcp
npm install
npm run build
cp config.example.json config.json   # edit devices, IPs, limits
```

Add it to Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "il-home": {
      "command": "node",
      "args": ["/path/to/il-home-mcp/dist/src/index.js"],
      "env": {
        "IL_HOME_MCP_CONFIG": "/path/to/il-home-mcp/config.json",
        "SENSIBO_API_KEY": "…",
        "SOLAREDGE_API_KEY": "…",
        "SOLAREDGE_SITE_ID": "…"
      }
    }
  }
}
```

Only connectors that have a section in `config.json` are enabled. Shelly is reached on your local network, so the server must run on a machine in the same network as the device.

### Configuration

```jsonc
{
  "limits": { "boilerMaxMinutes": 90, "acMinTempC": 16, "acMaxTempC": 30 },
  "policy": { "sensibo_*": "allow", "shelly_set_switch": "ask" },  // pattern -> allow | ask | deny
  "connectors": {
    "shelly":    { "devices": [{ "id": "boiler", "name": "Dud shemesh", "host": "192.168.1.50", "role": "boiler" }] },
    "sensibo":   { "apiKey": "${SENSIBO_API_KEY}" },
    "solaredge": { "apiKey": "${SOLAREDGE_API_KEY}", "siteId": "${SOLAREDGE_SITE_ID}" }
  }
}
```

---

## Tools (v0.1)

| Tool | Risk | What it does |
|---|---|---|
| `shelly_list_devices` | read | Configured relays and their role |
| `shelly_get_status` | read | On/off, live watts, voltage, energy |
| `shelly_set_switch` | write | On/off with automatic hardware off-timer |
| `sensibo_list_acs` | read | All ACs, state, room temperature and humidity |
| `sensibo_set_ac` | write | On/off, mode, target temperature, fan |
| `solaredge_power_now` | read | Live solar production, consumption, grid, surplus |
| `solaredge_overview` | read | Energy today / month / year / lifetime |

---

## Architecture

```
src/
  core/          types, permission policy + loop guard, config, http helper
  connectors/
    index.ts     registry: one line per vendor
    shelly/      one folder per vendor, self-contained
    sensibo/
    solaredge/
  server.ts      wraps every connector tool in the safety pipeline
  index.ts       stdio entry point
test/            end-to-end tests with mocked vendor APIs (no devices needed)
```

Design rules: connectors only translate between a vendor API and simple tools; all safety decisions live in `core/` so they are the same for every vendor; every connector is testable without hardware.

---

## Roadmap

1. **v0.1** — Shelly, Sensibo, SolarEdge, safety pipeline ✅
2. **v0.2** — Switcher, CoolAutomation; solar-surplus boiler routine as a ready-made prompt
3. **v0.3** — Remote (Streamable HTTP) transport with authentication; Somfy, Enphase
4. **v0.4** — Critical-category connectors (PalGate, locks, alarms) with mandatory confirmation and audit log
5. **Hosted version** — for people who don't want to run a server: managed credentials, multi-site, WhatsApp interface

---

## Contributing

Contributions are welcome, especially connectors for devices common in Israel. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/CONNECTOR_GUIDE.md](docs/CONNECTOR_GUIDE.md). Please open an issue first to claim a vendor so two people don't build the same connector.

## Disclaimer

This software controls physical equipment, including high-load electrical devices. Use it at your own risk, keep the safety limits conservative, and never use it as the only protection for safety-critical systems. Not affiliated with any of the vendors listed.

## License

[Apache 2.0](LICENSE) © Yonatan Langer
