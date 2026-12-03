# Run Gesher on Windows

English | [עברית](RUN-WINDOWS.he.md)

A step-by-step setup for Windows 10/11, with a Switcher water heater as the example. This guide comes from the first real-device setup; every problem in the troubleshooting table really happened.

> **Shortcut:** with Node.js and Docker Desktop installed, start the bridge (step 4) and run `npx gesher setup` in PowerShell. It finds the devices, writes the config and connects Claude Desktop, replacing steps 3, 5 and 7. This guide stays useful for building from source and for troubleshooting.

**What runs where:**

```mermaid
flowchart LR
  A[Claude Desktop<br/>or MCP Inspector] -- starts --> B[Gesher<br/>Node.js]
  B -- HTTP :8000 --> C[switcher_webapi bridge<br/>Docker]
  C -- local network --> D[Switcher]
```

## 1. Install the tools

In PowerShell:

```powershell
winget install --id Git.Git -e
winget install --id Docker.DockerDesktop -e
winget install --id OpenJS.NodeJS.LTS -e     # skip if `node -v` shows v20 or newer
winget install --id Python.Python.3.12 -e    # skip if `python --version` works
```

Restart the PC. Open **Docker Desktop** once, accept the terms and wait for **Engine running**. Turn on *Start Docker Desktop when you sign in*.

Check in a **new** PowerShell window:

```powershell
node -v; python --version; git --version; docker info --format "{{.ServerVersion}}"
```

## 2. Put the PC and the Switcher on the same network

- The Switcher must be on your **main** Wi-Fi, not a **guest** network. Guest networks isolate devices: the Switcher app still works, but your PC can never see the Switcher.
- One network name can cover both 2.4 GHz and 5 GHz. The Switcher uses 2.4 GHz automatically.
- Mark your home network as **Private** (PowerShell **as administrator**; use the `InterfaceAlias` that `Get-NetConnectionProfile` shows, e.g. `WiFi`):

```powershell
Get-NetConnectionProfile
Set-NetConnectionProfile -InterfaceAlias "WiFi" -NetworkCategory Private
New-NetFirewallRule -DisplayName "Switcher discovery (UDP)" -Direction Inbound -Protocol UDP -LocalPort 20002,20003,10002,10003 -Action Allow -Profile Private
```

## 3. Find your Switcher

```powershell
pip install aioswitcher
switcher-discover-devices 60
```

Write down `device_id`, `device_key`, `ip_address` and the model in `device_type` (e.g. `Switcher Touch` → `touch`; see [docs/connectors/switcher.md](connectors/switcher.md)). Give the Switcher a fixed IP in your router if you can.

## 4. Start the Switcher bridge

```powershell
docker run -d --restart unless-stopped -p 127.0.0.1:8000:8000 --name switcher_webapi tomerfi/switcher_webapi:latest
Invoke-RestMethod "http://localhost:8000/switcher/get_state?type=touch&id=<device_id>&ip=<ip_address>&key=<device_key>"
```

You should see `state`, `power_consumption` and `time_left`. `127.0.0.1` keeps the bridge reachable only from this computer, not from the rest of the network.

This is a one-time step. `--restart unless-stopped` brings the bridge back whenever Docker runs, and Docker Desktop keeps running in the background (whale icon near the clock) even after you close its window. To check: `docker ps` lists `switcher_webapi` as *Up*. If you quit Docker Desktop or turn off *Start Docker Desktop when you sign in*, Switcher commands stop until Docker runs again.

## 5. Install Gesher and write the config

```powershell
cd $HOME
git clone https://github.com/yonatan-langer83/gesher
cd gesher
npm ci
npm run build
```

Write `config.json` (replace the values in `< >`):

```powershell
$json = @'
{
  "language": "he",
  "limits": { "boilerMaxMinutes": 90 },
  "connectors": {
    "switcher": {
      "bridgeUrl": "http://localhost:8000",
      "devices": [
        { "id": "boiler", "name": "דוד שמש", "type": "touch", "deviceId": "<device_id>", "ip": "<ip_address>", "key": "<device_key>", "role": "boiler" }
      ]
    }
  }
}
'@
[System.IO.File]::WriteAllText("$HOME\gesher\config.json", $json)
```

## 6. Test without AI: MCP Inspector

```powershell
$env:GESHER_CONFIG="$HOME\gesher\config.json"
npx @modelcontextprotocol/inspector node dist/src/index.js
```

Connect → **Tools** → `switcher_get_status` → **Execute Tool**. To switch off, use *Edit as JSON*: `{"device": "boiler", "on": false, "confirm": true}`.

## 7. Connect Claude Desktop

**Settings → Developer → Edit Config**. Add `mcpServers` at the top level (keep everything else in the file):

```json
{
  "mcpServers": {
    "gesher": {
      "command": "node",
      "args": ["C:\\Users\\<you>\\gesher\\dist\\src\\index.js"],
      "env": {
        "GESHER_CONFIG": "C:\\Users\\<you>\\gesher\\config.json",
        "GESHER_LANG": "he"
      }
    }
  }
}
```

Quit Claude Desktop from the taskbar tray (closing the window is not enough) and open it again. **Settings → Developer** shows *gesher · Running*. Ask: "מה מצב הדוד?"

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| A schedule runs at the wrong hour | The bridge clock is in another time zone (the image defaults to Israel time) | Recreate the bridge with your zone: `docker rm -f switcher_webapi`, then `docker run … -e TZ=<your zone> …` |
| `git pull`: *Your local changes to … package-lock.json would be overwritten* | `npm install` rewrote the lock file | `git checkout -- package-lock.json`, then `git pull` and `npm ci` (never changes the lock file) |
| `git` / `docker` not recognized | Not installed, or old PowerShell window | Install (step 1), open a new window |
| `failed to connect to the docker API … docker_engine` | Docker Desktop not running | Open Docker Desktop, wait for *Engine running* |
| `switcher-discover-devices` prints nothing | Switcher on a guest network, network marked Public, or firewall | Step 2 |
| `New-NetFirewallRule : Access is denied` | PowerShell not run as administrator | Right-click PowerShell → Run as administrator |
| Gesher can't read `config.json` after saving it in PowerShell | Older Gesher versions and the byte-order mark Windows PowerShell 5.1 adds | Update Gesher (`git pull`, `npm run build`), or save with `[System.IO.File]::WriteAllText` as above |
| "expected string, received undefined at device" in Claude Desktop | The app sent the tool call with empty arguments (seen in Claude Desktop on Windows, Dec 2026) | Check with `"GESHER_DEBUG": "1"` in `env`: the log shows `[gesher debug] tools/call …`. Since v0.2.1 the device may be omitted when only one is configured, so status questions still work. Turning on/off needs the arguments: use MCP Inspector meanwhile |

Debug mode: add `"GESHER_DEBUG": "1"` to `env`. Every incoming tool call is written to the server log (**Settings → Developer → gesher → View logs**).
