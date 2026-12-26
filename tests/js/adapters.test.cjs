// Tests for html/js/data/adapters.js (the wire-JSON -> view-shape mapping).
// Run with: node --test tests/js/adapters.test.cjs

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ADAPTERS = path.join(__dirname, "..", "..", "html", "js", "data", "adapters.js");

// adapters.js is a classic browser script: it expects `window` to be the
// global object, so `window.MW = ...` and the bare `MW` lookups that follow
// resolve to the same thing. Run it in this realm with a temporary window
// global, so the objects it builds are ordinary ones the assertions can
// compare structurally.
function load() {
  const source = fs.readFileSync(ADAPTERS, "utf8");
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const prevWindow = globalThis.window;
  const hadMW = Object.prototype.hasOwnProperty.call(globalThis, "MW");
  const prevMW = globalThis.MW;

  globalThis.window = globalThis;
  try {
    vm.runInThisContext(source, { filename: ADAPTERS });
    return globalThis.MW.adapters;
  } finally {
    if (hadWindow) globalThis.window = prevWindow;
    else delete globalThis.window;
    if (hadMW) globalThis.MW = prevMW;
    else delete globalThis.MW;
  }
}

const A = load();

/* ---------- contacts ---------- */

test("adaptContact maps wire fields to view fields", () => {
  const got = A.adaptContact({
    publicKey: "A1B2C3D4E5F6",
    advName: "Hilltop Repeater",
    type: 2,
    flags: 3,
    outPathLen: 1,
    outPath: "d0",
    advLat: 45.4215,
    advLon: -75.6972,
    lastSeen: 1700000000,
    onDevice: true,
  });

  assert.deepEqual(got, {
    public_key: "A1B2C3D4E5F6",
    adv_name: "Hilltop Repeater",
    type: 2,
    last_seen: 1700000000,
    adv_lat: 45.4215,
    adv_lon: -75.6972,
    path: { mode: "manual", hops: ["d0"] },
    on_device: true,
    flags: 3,
  });
});

test("adaptContact passes the MeshCore type through", () => {
  for (const [type, name] of [[1, "companion"], [2, "repeater"], [3, "room"], [4, "sensor"]]) {
    assert.equal(A.adaptContact({ publicKey: "ab", type }).type, type, name);
  }
});

test("adaptContact: outPathLen < 0 is flood", () => {
  const got = A.adaptContact({ publicKey: "ab", outPathLen: -1, outPath: "" });
  assert.deepEqual(got.path, { mode: "flood", hops: [] });
});

test("adaptContact: outPathLen 0 is direct", () => {
  const got = A.adaptContact({ publicKey: "ab", outPathLen: 0, outPath: "" });
  assert.deepEqual(got.path, { mode: "direct", hops: [] });
});

test("adaptContact: outPathLen > 0 is manual, split into 1-byte hops", () => {
  const got = A.adaptContact({ publicKey: "ab", outPathLen: 3, outPath: "A1d02c" });
  assert.deepEqual(got.path, { mode: "manual", hops: ["a1", "d0", "2c"] });
});

test("adaptContact: a long manual path keeps every hop in order", () => {
  const got = A.adaptContact({ publicKey: "ab", outPathLen: 6, outPath: "a1d02c3f6f77" });
  assert.deepEqual(got.path.hops, ["a1", "d0", "2c", "3f", "6f", "77"]);
});

test("adaptContact: advLat/advLon both 0 mean unknown", () => {
  const got = A.adaptContact({ publicKey: "ab", advLat: 0, advLon: 0 });
  assert.equal(got.adv_lat, null);
  assert.equal(got.adv_lon, null);
});

test("adaptContact: a single zero coordinate is a real coordinate", () => {
  const got = A.adaptContact({ publicKey: "ab", advLat: 0, advLon: -75.6972 });
  assert.equal(got.adv_lat, 0);
  assert.equal(got.adv_lon, -75.6972);
});

test("adaptContact: missing coordinates are null", () => {
  const got = A.adaptContact({ publicKey: "ab" });
  assert.equal(got.adv_lat, null);
  assert.equal(got.adv_lon, null);
});

test("adaptContact: lastSeen 0 means never seen", () => {
  assert.equal(A.adaptContact({ publicKey: "ab", lastSeen: 0 }).last_seen, null);
  assert.equal(A.adaptContact({ publicKey: "ab" }).last_seen, null);
  assert.equal(A.adaptContact({ publicKey: "ab", lastSeen: 5 }).last_seen, 5);
});

test("adaptContact tolerates an empty row", () => {
  const got = A.adaptContact({});
  assert.equal(got.public_key, "");
  assert.equal(got.adv_name, "");
  assert.equal(got.on_device, false);
  assert.deepEqual(got.path, { mode: "direct", hops: [] });
});

test("adaptContactsResponse adapts the list and keeps total", () => {
  const got = A.adaptContactsResponse({
    contacts: [
      { publicKey: "aa", advName: "A", outPathLen: 0 },
      { publicKey: "bb", advName: "B", outPathLen: -1 },
    ],
    total: 7,
  });
  assert.equal(got.total, 7);
  assert.equal(got.contacts.length, 2);
  assert.equal(got.contacts[0].public_key, "aa");
  assert.deepEqual(got.contacts[1].path, { mode: "flood", hops: [] });
});

test("adaptContactsResponse handles an empty or missing list", () => {
  assert.deepEqual(A.adaptContactsResponse({ contacts: [], total: 0 }), { contacts: [], total: 0 });
  assert.deepEqual(A.adaptContactsResponse({}), { contacts: [], total: 0 });
  assert.deepEqual(A.adaptContactsResponse(null), { contacts: [], total: 0 });
});

/* ---------- channels ---------- */

test("adaptChannel: nonzero channelId becomes ch-<id>", () => {
  const got = A.adaptChannel({ index: 2, name: "Ops Crew", channelId: 41 });
  assert.deepEqual(got, { slot: 2, id: "ch-41", name: "Ops Crew", type: "public", unread: 0 });
});

test("adaptChannel: channelId 0 falls back to the slot", () => {
  const got = A.adaptChannel({ index: 3, name: "Test Bench", channelId: 0 });
  assert.deepEqual(got, { slot: 3, id: "ch-slot-3", name: "Test Bench", type: "public", unread: 0 });
});

test("adaptChannel: slot 0 with channelId 0 is ch-slot-0, not ch-0", () => {
  assert.equal(A.adaptChannel({ index: 0, name: "Primary", channelId: 0 }).id, "ch-slot-0");
  assert.equal(A.adaptChannel({ index: 0, name: "Primary", channelId: 9 }).id, "ch-9");
});

test("adaptChannel: missing channelId falls back to the slot", () => {
  assert.equal(A.adaptChannel({ index: 5, name: "X" }).id, "ch-slot-5");
});

test("adaptChannelsResponse returns an array of channels", () => {
  const got = A.adaptChannelsResponse({
    channels: [
      { index: 0, name: "Primary", channelId: 0 },
      { index: 1, name: "Ops Crew", channelId: 12 },
    ],
  });
  assert.deepEqual(got, [
    { slot: 0, id: "ch-slot-0", name: "Primary", type: "public", unread: 0 },
    { slot: 1, id: "ch-12", name: "Ops Crew", type: "public", unread: 0 },
  ]);
});

test("adaptChannelsResponse handles an empty or missing list", () => {
  assert.deepEqual(A.adaptChannelsResponse({ channels: [] }), []);
  assert.deepEqual(A.adaptChannelsResponse({}), []);
  assert.deepEqual(A.adaptChannelsResponse(null), []);
});

/* ---------- messages ---------- */

const CHANNELS = [
  { slot: 0, id: "ch-slot-0", name: "Primary", type: "public", unread: 0 },
  { slot: 1, id: "ch-12", name: "Ops Crew", type: "public", unread: 0 },
];

test("adaptMessage: contact row maps to a contact-scoped message", () => {
  const got = A.adaptMessage({
    id: 91,
    ts: 1700000100,
    direction: "in",
    scope: "contact",
    peer: "C4D5E6F7A8B9",
    channelIdx: 0,
    text: "Are you seeing the new repeater?",
    snr: 7.5,
    acked: false,
  });

  assert.deepEqual(got, {
    id: 91,
    scope: "contact",
    peer: "c4d5e6f7a8b9",
    dir: "in",
    text: "Are you seeing the new repeater?",
    ts: 1700000100,
    channel_idx: null,
    channel_id: null,
    acked: false,
    snr: 7.5,
    txtType: null,
    sender: null,
  });
});

test("adaptMessage: contact peer is lowercased, dir out is kept", () => {
  const got = A.adaptMessage({ id: 1, direction: "out", scope: "contact", peer: "AbCdEf", text: "hi" });
  assert.equal(got.peer, "abcdef");
  assert.equal(got.dir, "out");
  assert.equal(got.scope, "contact");
});

test("adaptMessage: a positive channelIdx with no scope is a channel row", () => {
  const got = A.adaptMessage({ id: 2, channelIdx: 1, channelId: 12, text: "hello" });
  assert.equal(got.scope, "channel");
  assert.equal(got.peer, "ch-12");
  assert.equal(got.channel_idx, 1);
  assert.equal(got.channel_id, 12);
});

test("adaptMessage: channel scope with channelId resolves by id, channels arg ignored", () => {
  const got = A.adaptMessage(
    { id: 3, scope: "channel", channelIdx: 4, channelId: 77, text: "x" },
    CHANNELS
  );
  assert.equal(got.scope, "channel");
  assert.equal(got.peer, "ch-77");
  assert.equal(got.channel_id, 77);
  assert.equal(got.channel_idx, 4);
});

test("adaptMessage: channel scope without channelId resolves the slot via channels", () => {
  const got = A.adaptMessage({ id: 4, scope: "channel", channelIdx: 1, text: "x" }, CHANNELS);
  assert.equal(got.peer, "ch-12");
  assert.equal(got.channel_id, null);
  assert.equal(got.channel_idx, 1);
});

test("adaptMessage: channel scope without channelId or channels falls back to the slot id", () => {
  const got = A.adaptMessage({ id: 5, scope: "channel", channelIdx: 2, text: "x" });
  assert.equal(got.peer, "ch-slot-2");
  assert.equal(got.channel_id, null);
  assert.equal(got.channel_idx, 2);
});

test("adaptMessage: channels arg undefined is handled", () => {
  const got = A.adaptMessage({ id: 6, scope: "channel", channelIdx: 0, text: "x" }, undefined);
  assert.equal(got.peer, "ch-slot-0");
  assert.equal(got.channel_idx, 0);
});

test("adaptMessage: a slot missing from the channels arg falls back to the slot id", () => {
  const got = A.adaptMessage({ id: 7, scope: "channel", channelIdx: 9, text: "x" }, CHANNELS);
  assert.equal(got.peer, "ch-slot-9");
});

test("adaptMessage: channelId 0 is treated as unknown", () => {
  const got = A.adaptMessage({ id: 8, scope: "channel", channelIdx: 1, channelId: 0, text: "x" }, CHANNELS);
  assert.equal(got.peer, "ch-12");
  assert.equal(got.channel_id, null);
});

test("adaptMessage: snr is kept as a number", () => {
  const got = A.adaptMessage({ id: 9, scope: "contact", peer: "ab", text: "x", snr: 0 });
  assert.equal(got.snr, 0);
});

test("adaptMessage: a signed post's author becomes the sender", () => {
  const named = A.adaptMessage({
    id: 11, scope: "contact", peer: "6a7b8fc949c4", direction: "in", text: "Hobby",
    senderPrefix: "A1B2C3D4", senderName: "Ann",
  });
  assert.equal(named.sender, "Ann");
  // Unknown author: the key prefix is all we have.
  const unnamed = A.adaptMessage({
    id: 12, scope: "contact", peer: "6a7b8fc949c4", direction: "in", text: "Hobby",
    senderPrefix: "A1B2C3D4",
  });
  assert.equal(unnamed.sender, "a1b2c3d4");
  // Plain messages carry no author.
  assert.equal(A.adaptMessage({ id: 13, scope: "contact", peer: "ab", text: "x" }).sender, null);
});

test("adaptMessage: a room post is dated by the sender's timestamp", () => {
  // Room server replays history: receipt is now, the post is days old.
  const got = A.adaptMessage({
    id: 14, scope: "contact", peer: "6a7b8fc949c4", direction: "in", text: "Hobby",
    ts: 1798312997, senderTimestamp: 1793124884,
  });
  assert.equal(got.ts, 1793124884);
});

test("adaptMessage: a sender clock ahead of receipt falls back to receipt time", () => {
  const got = A.adaptMessage({
    id: 15, scope: "contact", peer: "3d5a80edd03f", direction: "in", text: "x",
    ts: 1798312997, senderTimestamp: 1798312997 + 28 * 3600,
  });
  assert.equal(got.ts, 1798312997);
  // No sender timestamp (outbound rows) means receipt time.
  assert.equal(A.adaptMessage({ id: 16, scope: "contact", peer: "ab", ts: 100 }).ts, 100);
});

test("adaptMessage: acked is coerced to a boolean", () => {
  assert.equal(A.adaptMessage({ id: 10, scope: "contact", peer: "ab", acked: true }).acked, true);
  assert.equal(A.adaptMessage({ id: 10, scope: "contact", peer: "ab" }).acked, false);
});

test("adaptMessagesResponse maps every row and passes channels through", () => {
  const got = A.adaptMessagesResponse(
    {
      messages: [
        { id: 1, scope: "contact", peer: "AB", direction: "in", text: "one", ts: 10 },
        { id: 2, scope: "channel", channelIdx: 1, direction: "out", text: "two", ts: 11 },
      ],
      total: 2,
    },
    CHANNELS
  );
  assert.equal(got.length, 2);
  assert.equal(got[0].peer, "ab");
  assert.equal(got[1].peer, "ch-12");
  assert.equal(got[1].dir, "out");
});

test("adaptMessagesResponse handles an empty or missing list", () => {
  assert.deepEqual(A.adaptMessagesResponse({ messages: [] }), []);
  assert.deepEqual(A.adaptMessagesResponse({}), []);
  assert.deepEqual(A.adaptMessagesResponse(null, CHANNELS), []);
});

/* ---------- status ---------- */

test("adaptStatus reads the health body", () => {
  const got = A.adaptStatus({
    version: "1.4.0",
    daemonTarget: "192.168.250.112:50051",
    status: { daemon: true, device: false },
  });
  assert.deepEqual(got, {
    daemon: true,
    device: false,
    version: "1.4.0",
    daemonTarget: "192.168.250.112:50051",
  });
});

test("adaptStatus defaults to a dead connection", () => {
  assert.deepEqual(A.adaptStatus({}), { daemon: false, device: false, version: "", daemonTarget: "" });
  assert.deepEqual(A.adaptStatus(null), { daemon: false, device: false, version: "", daemonTarget: "" });
});

/* ---------- module shape ---------- */

test("adapters.js exports the contract surface and nothing else", () => {
  assert.deepEqual(Object.keys(A).sort(), [
    "adaptChannel",
    "adaptChannelsResponse",
    "adaptContact",
    "adaptContactsResponse",
    "adaptMessage",
    "adaptMessagesResponse",
    "adaptStatus",
  ]);
});
