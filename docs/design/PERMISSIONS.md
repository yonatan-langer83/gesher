# Design: users and permissions (hosted Gesher)

English | [עברית](PERMISSIONS.he.md)

Status: **design, not built.** The local version has one user (whoever owns `config.json`). The hosted version is shared: a couple at home, a team in an office, a facility manager across sites. This document fixes the model before any code, so the panel, the tools and the database all follow one set of rules.

## Principles

1. **Every call has a person behind it.** Each AI connection signs in (OAuth, as defined by the MCP authorization spec); a tool call is always "user X, through client Y".
2. **Least access by default.** A new member sees nothing until granted.
3. **What you can't use, you don't see.** Devices without permission are left out of `gesher_list_devices`, the panel and the AI's view.
4. **Permissions sit on top of safety, never instead of it.** Limits, confirmations and "no switching by memory" apply to everyone, owners included.
5. **Everything is logged.** Who did what, when, on which device, through which client, with what result.

## Model

```mermaid
flowchart TD
  U[User] -->|member of| S[Space: household or organization]
  S --> Site[Site: Home / Haifa office]
  Site --> Room[Room: Living room / Meeting room 4]
  Room --> D[Device]
  G[Grant: role + scope] --> U
  G -. applies to .-> S & Site & Room & D
```

- **Space**: a household or an organization. Owns the devices and the brand accounts (Switcher, Sensibo, Shelly…). Names and aliases are unique inside a space.
- **Site → room → device**: the same places used for naming (`site`, `room`).
- **Grant**: a role on a scope (whole space, a site, a room or one device). A user can have several grants.

### Rights and roles

| Right | Allows | Maps to tools with risk |
|---|---|---|
| `view` | See device and status | `read` |
| `control` | On/off, temperature, mode | `write` |
| `schedule` | Create / delete schedules | schedule tools |
| `configure` | Rename, aliases, places, limits, add devices | admin actions |
| `manage` | Members and grants | admin actions |

| Role | Rights |
|---|---|
| Owner | all, on the whole space (at least one owner per space) |
| Admin | all except removing owners |
| Member | view, control, schedule |
| Viewer | view |
| Guest | view + control, usually limited to rooms and time (e.g. a cleaner, a visitor in a meeting room) |

`critical` tools (gates, locks, alarms) need an **explicit** grant on that device, even for members, plus confirmation every time.

### Examples

| Situation | Grants |
|---|---|
| Home: Yonatan and his wife | both Owner of "Home" |
| Babysitter | Guest on "Home / Living room AC", weekdays 16:00–20:00 |
| Office employee | Member on "Haifa office / My office"; Viewer on "Haifa office" |
| Reception | Member on all meeting rooms of "Tel Aviv office" |
| Facility manager | Admin on sites "Haifa office" and "Tel Aviv office" |

### Personal words: "my office"

"My office" means a different room for every person. Each user can keep **personal aliases** (e.g. `my office → Haifa office / Room 3`), resolved only for that user. Shared names stay unique per space.

### Limits per role (optional)

Admins can narrow safety limits for a role or a scope, never widen them beyond the space limits. Example: guests may set ACs only between 22 and 26 °C.

## Enforcement (one place)

```
tool call → who is the user? → device resolved (id / name / alias / personal alias)
  → permission check (right needed by the tool on this device's scope) → deny = not found / not allowed
  → loop guard → policy (allow / ask / deny) → limits → vendor API → audit log
```

The check lives in the core, before the connector runs, so every connector gets it for free.

## Data (sketch)

`spaces` · `members (space, user, status)` · `grants (user, role, scope_type, scope_id, valid_from, valid_to, days)` · `devices (space, site, room, connector, naming, config_ref)` · `personal_aliases (user, alias, device)` · `audit (time, user, client, device, tool, args, decision, result)`. Brand credentials are stored per space, encrypted, never returned to clients.

## Open questions

- Invitations: by email link or phone number (WhatsApp)?
- Can a member share a device with a guest, or only admins?
- How long is the audit log kept, and who can read it (privacy at work)?
- Emergency override (e.g. switch off everything) for owners only?
