# Dashboard parity gaps: mock UI to live backend

**Scope:** this document covers the browser UI and the Go HTTP/WebSocket bridge in this repository. The matching daemon-side work is tracked in the [daemon parity gap inventory](https://github.com/benbaptist/meshwarden-daemon/blob/main/DAEMON_PARITY_GAPS.md).

## Summary

The Go bridge already exposes the daemon's current gRPC methods, and a test checks that every unary RPC has a REST route and every stream is exposed. The missing work is not broad route coverage: the dashboard still initializes from mock data and has no live API integration, and some mock UI concepts have no current daemon RPC or response fields. For those, adding a Go route alone cannot close the gap; the daemon contract and implementation must come first.

Status labels describe the current code, not MeshCore's theoretical capabilities:

- **Already supported** — the current Go bridge has a suitable endpoint and the daemon RPC exists.
- **Partial** — there is relevant data or an operation, but the mock UI needs an adapter, more fields, or additional semantics.
- **Missing** — there is no suitable current endpoint/contract for the requested UI behavior.
- **Frontend-local** — this is per-browser presentation state; it does not need a daemon API unless product requirements change.

## Existing bridge surface

The current bridge provides REST endpoints for status/device information and configuration, contacts, messages, channels, packet queries/statistics, and proxy status; `/api/v1/health` and `/api/v1/ws` provide health and live events. The endpoint-to-RPC table is in [DEVELOPMENT.md](./DEVELOPMENT.md). The Go test `TestRoutesCoverEveryRPC` checks current RPC coverage.

Existing end-to-end areas to wire first:

| UI area | Status | Current API and integration work |
|---|---|---|
| Node/device status and identity | **Partial** | `GET /status`, `/device/self`, `/device/info`, `/device/battery`, `/device/stats`, `/health`; load and map these into the settings/account view. `GetStatus` has daemon/device connectivity, device name/key, transport, and daemon version; device detail payloads are generic JSON. |
| Contact list, sync, removal, ping | **Partial** | `GET /contacts`, `POST /contacts/sync`, `DELETE /contacts/{publicKey}`, and `POST /contacts/{publicKey}/ping` exist. Implement list pagination/filtering, map the response to the view model, and treat removal as `onDevice=false` rather than assuming the daemon erased the archived contact. |
| Advertise self | **Already supported** | `POST /device/advert` accepts `flood`; call it for the UI's Flood/Zero Hop choices and report the command result. |
| Direct and channel conversations | **Partial** | `GET/POST /messages` and channel-message routes exist. Load older history with pagination, map response fields, send via the correct route, and reconcile the returned message ID/ack state with subsequent REST or event updates. |
| Channel list and live slot details | **Partial** | `GET /channels` lists channels currently on the device. Map `index`, `channelId`, `name`, and `flags`; use the stable daemon channel ID for history queries where available, not a fabricated string ID. |
| Live updates | **Partial** | `/api/v1/ws` relays daemon events and connection status. Add a browser WebSocket client, event-to-store updates, reconnect behavior, and REST refresh after reconnect/status recovery. |

### Response and event adaptation required

The Go bridge returns protobuf JSON (camelCase), while the mock UI uses JavaScript objects with different names and sometimes different structures. Add one explicit frontend adapter/model boundary rather than letting every view interpret wire payloads independently. Examples:

- `publicKey`, `advName`, `lastSeen`, `advLat`, and `advLon` need mapping to the current contact view model's `public_key`, `adv_name`, `last_seen`, `adv_lat`, and `adv_lon`.
- `MessageRecord.direction` is `in`/`out`, while the mock view uses `dir`; timestamps and `channelIdx`/`channelId` also need consistent mapping. Room posts carry `senderName`/`senderPrefix`, which the adapter maps to the bubble's `sender` label.
- `Contact.outPath`/`outPathLen` are not the UI's `{mode, hops}` path object. A display/edit conversion needs an agreed representation; writing edits back requires a daemon operation.
- The daemon returns numeric `channelId` and slot `index`; the mock uses IDs such as `ch-public` and a `slot` field. Use a stable canonical ID in routes, Vue keys, and message queries, with a view adapter for labels.
- `JsonResponse.json` and event `payloadJson` are inlined JSON values by the bridge. Do not parse them as strings a second time.
- Command operations can return HTTP 200 with `{ "ok": false, "error": "..." }`; check `ok` rather than treating every 2xx as success. Transport/RPC errors use the documented `{code,message}` body.

## UI parity gaps by feature

| Mock UI behavior/data | Status | Dashboard-side work / dependency |
|---|---|---|
| Initial load and shared reactive store | **Missing** | Replace `MW.mockData` initialization in `html/js/store.js` with API-backed loading and a request/error/loading lifecycle. Add a small browser API client for REST and WebSocket. This is the entry point for all live functionality. |
| Manual Add contact form (key, type, optional name) | **Missing** | No current REST route exists. Requires a new daemon gRPC operation/defined semantics first; then add the Go route, generated client stubs if the proto changes, and call it from the form. Existing sync only fetches contacts from the node. |
| Contact profile details: name/type/location/last heard | **Partial** | Map current daemon contact fields. Coordinates and seen times are present; account for zero-valued coordinates/timestamps as unknown according to the agreed contract. |
| Contact model/firmware, battery, SNR, and room `authed` mock fields | **Missing/Partial** | These are not fields in the typed contact response. The current local-device battery endpoint is not per-contact telemetry. Only render fields for which the daemon supplies data; per-contact details require the daemon work in the companion document. |
| Favorite toggle | **Done** | Favorites are stored on the daemon (`favorites` table) behind `GET /api/v1/favorites` and `PUT /api/v1/favorites/{publicKey}`, so they follow the account across browsers. The store flips locally first and rolls back if the write fails. |
| Path display/editor and selectable hash width | **Partial** | Read the current device-reported path where possible and present a conversion to the editor model. Path mutation needs a daemon API. The selected hash width is currently mock state; retain it as a browser preference unless a daemon-owned source of truth is specified. |
| Contact telemetry fetch, saved password, forget, and five-entry history | **Missing** | No current endpoint accepts a contact key/password or returns/persists remote telemetry history. Depends on a daemon RPC/storage contract; keep saved-password handling in an explicitly chosen secure client-side mechanism rather than returning secrets from the API. |
| Room authentication gate | **Done** | `POST /api/v1/contacts/{publicKey}/room/login` sends the room password with `send_login` and waits for the node's `LOGIN_SUCCESS`/`LOGIN_FAILED` push frame; `.../room/logout` ends the session. Auth state is per browser session (the daemon keeps no session), and a guest can still read the room without logging in. |
| Repeater Manage screen | **Done** | Its own pane at `/contacts/<key>/admin`, behind a password gate until a login succeeds for that node in this tab. `POST /api/v1/contacts/{publicKey}/command` sends a CLI line and the reply arrives as a contact message with `txt_type` CLI_DATA, recorded like any other. Tabs: Status, Node, Radio, Advert, Access, ACL, Regions, Advanced, Console. Unsupported variables are skipped and listed rather than failing the tab. The gear on a repeater/room row in the chat list opens this pane; chat contacts still go to the info page. |
| Create/join private/public channels, re-join Public, copy created secret | **Missing** | Current `GET /channels`, channel messaging, and backfill do not provide create/join/configure operations. Depends on new daemon contracts and service work. The Go route should expose typed operations and safe secret handling once those exist. |
| Channel labels/type/secret and unread badges | **Partial** | List response supplies current channel slot/name/flags/stable ID but not a display-ready mock object or channel secret. Adapt available fields. Unread/read state can remain browser-local for the current single-user UI; define whether channel secrets are ever returned and when. |
| Room conversation participant/sender labels | **Done** | `MessageRecord.senderName` (resolved by the daemon from contacts) or `senderPrefix` for an unknown author becomes the bubble's `sender` label in `adaptMessage`. Message times also come from `senderTimestamp` when it is not ahead of receipt, so room history is dated when the post was written rather than when it was replayed. |
| Map, clipboard sharing, theme | **Already supported / Frontend-local** | Map coordinates come from contact data; map tiles and share/copy are browser features. Theme preference should stay client-side. No new daemon route is implied. |
| Settings identity, node radio display, logout | **Partial** | Load available status/self/device fields. `role: "Owner"` is mock-only; the Go API currently uses a configured bearer token, not user accounts. There is no logout/session-revocation endpoint. Decide whether logout only clears a browser-held token or whether user sessions/roles are a product requirement. |
| Packet log/statistics and proxy details | **Already supported** | Existing endpoints are available but not represented as a view in the current mock UI; they are not required for parity with the views currently shown. |

## Work order and validation

1. Agree on which fields are browser preferences versus daemon/device state, and define canonical frontend contact, message, and channel models.
2. Add the browser REST/WebSocket client and adapters; wire status, contacts, messages, channels, ping, advertise, and map using existing routes. Cover pagination, errors, in-band command failures, and reconnect/refetch behavior.
3. For each missing feature, implement the daemon contract/service/storage first (see [daemon gap list](../daemon/DAEMON_PARITY_GAPS.md)); then regenerate the Go gRPC client and add the corresponding Go REST route and route tests.
4. Connect the remaining UI actions only after the relevant operation and error behavior are defined. Keep user-specific read/favorite/theme state in the browser unless cross-device persistence is explicitly required.
5. Validate with Go `make test`, daemon tests for new service/storage behavior, frontend tests for field adapters and event updates, and an end-to-end run against a fake gRPC daemon covering success, in-band failure, RPC failure, and reconnect.

This is a gap inventory, not an implementation: no runtime code or APIs are changed by this document.
