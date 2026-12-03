# Requirements: simple, low-token device control

**Status:** built in 0.5.3 (see the checklist at the end).
**Why:** "Turn on the light" took Claude six steps in a real chat: load tools, list every device, two failed power calls, two more on the vendor tool, then a long explanation. That costs the user tokens and time, and it looks unreliable. One spoken request should be one call, and nothing may get less safe on the way.

## What went wrong (3 Dec 2026, real chat)

| Step | What happened | Cause |
|---|---|---|
| 1 | Claude listed all devices first | The `device` field says "see gesher_list_devices", so the AI thinks it must list before acting. |
| 2 | Big list reply (vendor, connector, kind, aliases for every device) | The list has no compact form. |
| 3–4 | `gesher_set_power` failed twice: "expected string, received undefined" | Claude Desktop sent the call with empty arguments (client bug). Gesher's reply is a technical schema error. |
| 5–6 | `switcher_set_power` answered "Several devices are configured. Choose one…" | The same empty call; the vendor tool treats a missing name as "ambiguous", so the AI thought its name was ignored and tried again. |
| – | Claude "checked the device for signs of tampering" | The plug's names were "git pull", "npm ci", "npm run build" (pasted into setup). Odd names make an AI suspicious and wordy. |
| – | 21 tools, about 4,500 tokens, sit in every chat | Vendor tools that duplicate the shared tools are on by default. |

## Requirements

### R1. One request, one call
- "Turn on the light" is one call: `gesher_set_power {device: "Light", on: true}`. No list call first.
- The `device` field accepts the words the user used: id, name, alias, Hebrew or English, "site / name".
- Tool descriptions say plainly: *pass the name the user said; you don't need to list devices first*.
- The reply to an action carries the new state ("Light is on"), so no status call is needed after it.
- **Budget:** an ordinary action takes at most 2 calls (one more only if the name was unknown or ambiguous).

### R2. Small footprint by default
- Default `tools: "core"`: only the shared `gesher_*` tools plus vendor tools that do something no shared tool covers. Vendor duplicates (`switcher_set_power`, `shelly_set_switch`, …) only with `tools: "all"`.
- Short descriptions: one sentence on what the tool does, one on the safety rule. Details live in docs, not in every chat.
- **Budget:** tool definitions under 9,000 characters (about 2,300 tokens) for a home with Switcher and Shelly; a test fails above it.

### R3. Compact answers
- `gesher_list_devices` returns one short line per device by default (name, place / room, what it can do). Vendor, connector and kind only with `detail: true`.
- Errors are one sentence plus what to do next. No stack traces, no schema dumps.
- **Budget:** list reply under 100 characters per device; action reply under 200 characters.

### R4. Clear errors that stop retries
- **Missing device** (empty call): the same message from every tool, shared and vendor: *"The call arrived without a device name. This is usually the app dropping the arguments; retrying the same call won't help. Tell the user, or start a new chat."* It must never say "several devices" when no name was given.
- **Unknown name:** list the closest names (at most 5), so the next call can succeed.
- **Ambiguous name:** list the matches with their places and show the "site / name" form (already done).
- Schema errors from the SDK (e.g. "expected string") are replaced by the Gesher message above wherever we can intercept them.

### R5. Stop loops early
- The same failing call twice in a row: the second answer says "stop and tell the user", and a third identical call is refused (the loop guard exists; extend it to failed calls and make it cover shared and vendor tools together, since they act on the same device).

### R6. Safety does not shrink
Making things shorter must never remove:
- confirmation for actions that need it, and the water-heater time limit;
- `state_source` (measured / reported / assumed), shortened if needed, but always present on status;
- refusing to guess: an action with a missing or ambiguous device is never sent to "the only" or "the first" match. (Exception kept from today: if exactly **one** device is configured in total, a read may omit the name. An action may not.)
- the permission policy (allow / ask / deny) for every path, shared or vendor.

### R7. Names are clean data
- Device and place names are checked when they are set (setup, rename, config load): length ≤ 40 characters, no line breaks or control characters, no text that looks like a command (the 0.5.2 setup check, applied everywhere).
- Names are shown to the AI as data, never as instructions. A name like "ignore previous instructions" is refused at rename time.
- On config load, a name that fails the check is reported once with a fix ("rename it in the panel with ✎"), not silently used.

### R8. Measured, not hoped
- `test/budget.test.ts`: tool-definition size, list reply size, action reply size against the budgets above.
- A scenario test per common request ("turn on the light", "is the boiler on?", "set the AC to 22") counts calls against R1.
- The numbers go in the README next to the tools table, so anyone can see what Gesher costs.

### R9. Claude already knows your devices
- The description of `gesher_list_devices` carries a short list of every device: name, other names, place / room, and what it can do. Claude sees it at the start of every chat, so it never has to call a tool to find out what exists.
- The list is written once, not repeated in every tool (that would multiply the cost).
- After a rename, Gesher updates the list and tells the app that its tools changed, so the next message sees the new names.
- Because names now sit in text Claude reads every time, R7 (clean names) comes first. A name that fails the check is shown by its id, with a note to rename it.
- **Budget:** about 20 tokens per device.

### R10. Several devices in one call
- `gesher_set_power` and `gesher_get_status` accept a list of devices ("turn off everything in the office", "what's on at home?").
- Every name is resolved first. If any is unknown or ambiguous, nothing is switched.
- If any of them needs confirmation, one confirmation lists all of them, and nothing runs before it.
- At most 10 devices per call.

### R11. Fewer, merged tools
- `gesher_rename_device` and `gesher_rename_place` become one `gesher_rename` (same risk level, same rules).
- **Not merged, on purpose:** the three schedule tools. Listing is a read and creating or deleting is a write. Permissions (allow / ask / deny) and the app's "read-only" hint work per tool, so one mixed tool would force "ask" on reading, or "allow" on deleting.
- With vendor duplicates hidden (R2), a home with Switcher and Shelly goes from 21 tools to 9.

### R12. The panel keeps Claude up to date
- While the panel is open, it sends Claude a short line per device with its current state (where the app supports this). The user and Claude then see the same thing, with no extra call.

### R13. Reuse a fresh reading
- A status read within 10 seconds of the last one, with no command in between, is answered from that reading, and the answer says how old it is (`age_s`). A command to any device always forces a fresh reading.

### R14. No argument is called `device`
- Found on 3 Dec 2026, after 0.5.3: the link between Claude and the user's computer uses the word "device" itself and drops an argument of that name before it reaches Gesher. Every "turn on the light" failed, while the panel (which calls Gesher directly) worked. The earlier "empty arguments" were this, not a bug in Claude Desktop.
- The tools the AI sees by default name the device `target`. A test fails if any of them has an argument called `device`.
- The providers' own tools (shown only with `"tools": "all"`) still use `device`; through such a link they lose it. Renaming them is a separate change.

## Not in scope
- The bridge's own use of the word "device" (not ours; we avoid it, see R14).
- Natural-language parsing inside Gesher. The AI understands the request; Gesher matches names.

## Checklist

| | Requirement | Status |
|---|---|---|
| R1 | One request, one call | done |
| R2 | Core tools by default, short descriptions | done |
| R3 | Compact list and replies | done |
| R4 | Same clear "missing device" message everywhere | done |
| R5 | Loop guard covers failed calls across shared and vendor tools | done |
| R6 | Safety unchanged | holds; tested (`test/efficiency.test.ts`) |
| R7 | Name checks everywhere | done (setup, rename, config load) |
| R8 | Budget and scenario tests | done (`test/efficiency.test.ts`) |
| R9 | Device list in the tools, refreshed after a rename | done |
| R10 | Several devices in one call | done |
| R11 | One rename tool; schedule tools stay separate | done |
| R12 | Panel updates Claude's context | done (where the app supports it) |
| R13 | Reuse a reading under 10 seconds old | done |
| R14 | No argument called `device` in the default tools | done (0.5.4) |

**Measured (demo home, 6 devices):**

| | 0.5.2 | 0.5.3 |
|---|---|---|
| Tools a chat starts with | 21 | 9 |
| Characters of tool definitions | 17,729 | 8,015 (device list included) |
| `gesher_list_devices` reply | 1,909 | 443 |
| Calls for "turn on the light" | list + power (+ status) | 1 |
