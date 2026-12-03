# Requirements: simple, low-token device control

**Status:** agreed requirements, not yet built (see the checklist at the end).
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
- **Budget:** list reply under 80 characters per device; action reply under 200 characters.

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

## Not in scope
- Fixing Claude Desktop's empty-arguments bug (not ours; we report it and make our answer clear).
- Natural-language parsing inside Gesher. The AI understands the request; Gesher matches names.

## Checklist

| | Requirement | Status |
|---|---|---|
| R1 | One request, one call | open |
| R2 | Core tools by default, short descriptions | open (`tools: "core"` exists, not default) |
| R3 | Compact list and replies | open |
| R4 | Same clear "missing device" message everywhere | open |
| R5 | Loop guard covers failed calls across shared and vendor tools | partly (identical-call guard exists) |
| R6 | Safety unchanged | holds today; every change is tested against it |
| R7 | Name checks everywhere | partly (setup only, since 0.5.2) |
| R8 | Budget and scenario tests | open |

**Measured today (demo home, 0.5.2):** 21 tools, 17,729 characters of definitions; `gesher_list_devices` reply 1,909 characters for 6 devices.
