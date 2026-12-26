/* MW.adapters — turns the bridge's wire JSON into the shapes the views use.

   Classic script (IIFE), no dependencies, sets window.MW.adapters.

   Wire JSON is proto3 camelCase (publicKey, advName, outPathLen, channelIdx,
   channelId, ...). Views speak snake_case (public_key, adv_name, ...) and
   want honest nulls where the daemon reports a zero placeholder, so every
   conversion lives here and nowhere else. */

(function () {
  window.MW = window.MW || {};

  /* ---------- small helpers ---------- */

  function str(v) {
    if (typeof v === "string") return v;
    return v == null ? "" : String(v);
  }

  // A finite number, or null when the field is absent or unusable.
  function num(v) {
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (typeof v === "string" && v.trim() !== "") {
      var n = Number(v);
      return isFinite(n) ? n : null;
    }
    return null;
  }

  function int(v, fallback) {
    var n = num(v);
    return n === null ? fallback : Math.trunc(n);
  }

  /* ---------- contacts ---------- */

  // outPathLen < 0 -> flood; === 0 -> direct; > 0 -> manual with the hex
  // outPath split into 1-byte (2 hex char) hop hashes.
  function adaptPath(c) {
    var len = int(c.outPathLen, 0);
    if (len < 0) return { mode: "flood", hops: [] };
    if (len === 0) return { mode: "direct", hops: [] };
    return { mode: "manual", hops: hexHops(c.outPath) };
  }

  function hexHops(outPath) {
    var hex = str(outPath).replace(/[^0-9a-fA-F]/g, "").toLowerCase();
    var hops = [];
    for (var i = 0; i + 2 <= hex.length; i += 2) hops.push(hex.slice(i, i + 2));
    return hops;
  }

  function adaptContact(c) {
    c = c || {};

    // 0/0 is the daemon's "no position advertised", not the null island.
    var lat = num(c.advLat);
    var lon = num(c.advLon);
    if ((lat === null || lat === 0) && (lon === null || lon === 0)) {
      lat = null;
      lon = null;
    }

    var seen = num(c.lastSeen);
    var flags = num(c.flags);
    var type = num(c.type);

    return {
      public_key: str(c.publicKey),
      adv_name: str(c.advName),
      type: type === null ? 0 : type,
      last_seen: seen === null || seen === 0 ? null : seen,
      adv_lat: lat,
      adv_lon: lon,
      path: adaptPath(c),
      on_device: !!c.onDevice,
      flags: flags === null ? 0 : flags,
    };
  }

  function adaptContactsResponse(r) {
    r = r || {};
    var list = Array.isArray(r.contacts) ? r.contacts : [];
    var total = num(r.total);
    return {
      contacts: list.map(adaptContact),
      total: total === null ? list.length : total,
    };
  }

  /* ---------- channels ---------- */

  // index is the device slot; channelId is the daemon's stable channel id and
  // is 0 when it does not know one. Private channels are indistinguishable
  // from public ones over this API, so type is always "public".
  function adaptChannel(c, fallbackSlot) {
    c = c || {};
    var slot = int(c.index, int(c.slot, int(fallbackSlot, 0)));
    var channelId = num(c.channelId);
    var id = channelId !== null && channelId !== 0 ? "ch-" + channelId : "ch-slot-" + slot;
    return {
      slot: slot,
      id: id,
      name: str(c.name),
      type: "public",
      unread: 0,
    };
  }

  function adaptChannelsResponse(r) {
    var list = Array.isArray(r) ? r : (r && Array.isArray(r.channels) ? r.channels : []);
    return list.map(function (c, i) {
      return adaptChannel(c, i);
    });
  }

  /* ---------- messages ---------- */

  // The wire always carries channelIdx (0 for contact rows), so "channelIdx
  // is present" only means something when the row has no explicit scope.
  function isChannelMessage(m) {
    if (m.scope === "channel") return true;
    if (m.scope === "contact") return false;
    var idx = num(m.channelIdx);
    return idx !== null && idx > 0;
  }

  // Channel messages are addressed by the daemon's channel id when it knows
  // one, else by the slot's current channel, else by the bare slot.
  function channelPeer(m, channels) {
    var channelId = num(m.channelId);
    if (channelId !== null && channelId !== 0) return "ch-" + channelId;

    var idx = num(m.channelIdx);
    if (idx !== null && Array.isArray(channels)) {
      for (var i = 0; i < channels.length; i++) {
        var ch = channels[i];
        if (!ch) continue;
        var slot = int(ch.slot, int(ch.index, null));
        if (slot !== idx) continue;
        if (ch.id) return String(ch.id);
        var chId = num(ch.channelId);
        if (chId !== null && chId !== 0) return "ch-" + chId;
      }
    }
    return "ch-slot-" + (idx === null ? 0 : idx);
  }

  // When the message happened. MeshCore stamps every message with the
  // sender's clock (for a room server post, the room server's clock when it
  // stored the post). A room server replays its history, so receipt time is
  // not when the post was written; prefer the sender's time unless it is
  // ahead of our receipt time (a clock that is wrong).
  function messageTime(m) {
    var received = num(m.ts) === null ? 0 : num(m.ts);
    var sent = num(m.senderTimestamp);
    if (sent === null || sent <= 0) return received;
    return sent <= received + 300 ? sent : received;
  }

  function adaptMessage(m, channels) {
    m = m || {};
    var channel = isChannelMessage(m);
    var idx = num(m.channelIdx);
    var channelId = num(m.channelId);
    // Signed posts (room server posts) name their author by a 4-byte key
    // prefix; the daemon resolves it to a contact name when it knows one.
    var senderPrefix = str(m.senderPrefix).toLowerCase();
    var senderName = str(m.senderName);

    return {
      id: num(m.id),
      scope: channel ? "channel" : "contact",
      peer: channel ? channelPeer(m, channels) : str(m.peer).toLowerCase(),
      dir: m.direction === "out" ? "out" : "in",
      text: str(m.text),
      ts: messageTime(m),
      channel_idx: channel ? idx : null,
      channel_id: channelId !== null && channelId !== 0 ? channelId : null,
      acked: !!m.acked,
      snr: num(m.snr),
      txtType: num(m.txtType),
      sender: senderName || senderPrefix || null,
    };
  }

  function adaptMessagesResponse(r, channels) {
    var list = Array.isArray(r) ? r : (r && Array.isArray(r.messages) ? r.messages : []);
    return list.map(function (m) {
      return adaptMessage(m, channels);
    });
  }

  /* ---------- status ---------- */

  function adaptStatus(health) {
    health = health || {};
    var st = health.status || {};
    return {
      daemon: !!st.daemon,
      device: !!st.device,
      version: str(health.version),
      daemonTarget: str(health.daemonTarget),
    };
  }

  MW.adapters = {
    adaptContact: adaptContact,
    adaptContactsResponse: adaptContactsResponse,
    adaptChannel: adaptChannel,
    adaptChannelsResponse: adaptChannelsResponse,
    adaptMessage: adaptMessage,
    adaptMessagesResponse: adaptMessagesResponse,
    adaptStatus: adaptStatus,
  };
})();
