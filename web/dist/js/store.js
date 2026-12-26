/* Reactive store — single source of truth for UI state.

   Data comes from MW.api (REST) and MW.adapters (view models); live updates
   arrive over the WebSocket that MW.api.connect() keeps open. Nothing here
   invents data: features the daemon cannot back yet stay in `features` as
   false and their actions are no-ops. */

(function () {
  window.MW = window.MW || {};
  var reactive = Vue.reactive;

  var CONTACT_TYPE = {
    1: { key: "companion", label: "Companion", icon: "message-circle", color: "#60a5fa" },
    2: { key: "repeater",  label: "Repeater",  icon: "radio-tower",    color: "#2dd4bf" },
    3: { key: "room",      label: "Room Server", icon: "server",       color: "#a78bfa" },
    4: { key: "sensor",    label: "Sensor",    icon: "thermometer",    color: "#fbbf24" },
  };

  // Message-ish events: refetch the thread they belong to.
  // Event type strings as the daemon sends them (meshcore EventType values).
  var MESSAGE_EVENTS = {
    contact_message: 1,
    channel_message: 1,
    acknowledgement: 1,
    message_sent: 1,
  };
  // Contact-list events: the list changed under us, so reload it (debounced).
  var CONTACT_EVENTS = { new_contact: 1, contact_deleted: 1, contacts: 1 };

  // Module-local state. Not reactive and not part of the store surface.
  var initPromise = null;
  var wsHandle = null;
  var wsOpenedOnce = false;
  var localSeq = 0;
  var contactsTimer = null;
  var adminQueues = {}; // public_key -> tail of the in-flight command chain

  // The admin login lives on the node, not in the browser, so this is only a
  // note that we logged in during this tab. Cleared when the tab closes.
  var ADMIN_AUTH_KEY = "mw-admin-auth";

  function loadAdminAuth() {
    try {
      var raw = sessionStorage.getItem(ADMIN_AUTH_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === "object" ? obj : {};
    } catch (e) {
      return {};
    }
  }

  function saveAdminAuth(map) {
    try {
      sessionStorage.setItem(ADMIN_AUTH_KEY, JSON.stringify(map || {}));
    } catch (e) {
      /* storage unavailable; the login still holds for this page load */
    }
  }

  /* ---------- small helpers ---------- */

  function text(v) { return v == null ? "" : String(v); }

  // Errors reach the UI as plain strings; raw Error objects and API bodies
  // never leave this file.
  function errText(e, fallback) {
    if (typeof e === "string" && e) return e;
    if (e && e.message) return String(e.message);
    if (e && e.error) return String(e.error);
    return fallback || "Something went wrong";
  }

  // The node answers refusals with a JSON blob like
  // {"error_code": 6, "code_string": "ERR_CODE_ILLEGAL_ARG"}. Turn the known
  // codes into something a person can read.
  var DEVICE_ERRORS = {
    ERR_CODE_UNSUPPORTED_CMD: "The node does not support that command.",
    ERR_CODE_NOT_FOUND: "The node could not find what was asked for.",
    ERR_CODE_TABLE_FULL: "The node's table is full.",
    ERR_CODE_BAD_STATE: "The node is not in a state to do that.",
    ERR_CODE_FILE_IO_ERROR: "The node could not write to flash.",
    ERR_CODE_ILLEGAL_ARG: "The node rejected the value.",
  };

  function deviceErrorText(err, fallback) {
    var s = typeof err === "string" ? err : (err && (err.message || err.error)) || "";
    if (s) {
      var m = /ERR_CODE_[A-Z_]+/.exec(s);
      if (m && DEVICE_ERRORS[m[0]]) return DEVICE_ERRORS[m[0]];
    }
    return errText(err, fallback);
  }

  // Device commands answer HTTP 200 with {ok:false,error} on refusal.
  function unwrap(res, fallback) {
    if (res && res.ok === false) return { ok: false, error: deviceErrorText(res.error, fallback) };
    return { ok: true };
  }

  // JsonResponse: the bridge inlines the library's JSON payload as `json`.
  // Older/raw shapes may still carry it as a string, so accept both.
  function inlineJson(res) {
    if (!res) return null;
    var v = res.json !== undefined ? res.json : res;
    if (typeof v === "string") {
      try { v = JSON.parse(v); } catch (e) { return null; }
    }
    return v && typeof v === "object" ? v : null;
  }

  // A failed TRACE probe is a timeout, not a broken request: say so plainly.
  function pingError(e) {
    if (e && e.code === "DeadlineExceeded") return "No reply within 5 seconds";
    return errText(e, "Ping failed");
  }

  // The daemon stores the 6-byte prefix the node reports, while a view holds
  // the full public key. Treat one as the same peer when it prefixes the
  // other. Only hex keys qualify, so channel ids ("ch-2" vs "ch-20") stay
  // exact.
  function samePeer(a, b) {
    var x = text(a).toLowerCase();
    var y = text(b).toLowerCase();
    if (!x || !y) return false;
    if (x === y) return true;
    if (x.length < 12 || y.length < 12) return false;
    if (!/^[0-9a-f]+$/.test(x) || !/^[0-9a-f]+$/.test(y)) return false;
    return x.indexOf(y) === 0 || y.indexOf(x) === 0;
  }

  function isEvent(map, type) {
    return Object.prototype.hasOwnProperty.call(map, type);
  }

  var store = reactive({
    /* ---------- data ---------- */

    account: null,        // {name, public_key, role} once /status answers
    contacts: [],
    channels: [],
    messages: [],
    health: null,         // {daemon, device, version, daemonTarget}
    daemonVersion: "",    // from /status: the meshcored build
    contactsTotal: 0,

    // Device configuration readouts for Settings (raw library JSON).
    deviceSelf: null,     // /device/self: name, radio_*, tx_power, coords
    deviceInfo: null,     // /device/info: model, firmware, limits
    deviceBattery: null,  // /device/battery: level, used_kb, total_kb
    deviceStats: null,    // /device/stats: core, radio, packets
    deviceLoading: false,
    deviceLoaded: false,
    deviceError: null,

    /* ---------- lifecycle ---------- */

    ready: false,         // false until the first load settles
    loading: false,
    error: null,          // string | null
    errorCode: null,      // API error code (e.g. "Unauthenticated"), for the UI
    connection: { daemon: false, device: false, ws: false },

    // "scope:peer" -> {loading, error, loaded}
    threads: {},

    /* ---------- ui ---------- */

    theme: localStorage.getItem("mw-theme") || "dark",
    favorites: new Set(),
    pings: {},            // public_key -> { state: 'idle'|'busy'|'done', ms: number|null }
    roomAuth: {},         // public_key -> { at } while a room login is live
    adminAuth: loadAdminAuth(), // public_key -> { at } while an admin login is live
    telemetry: {},        // unbacked; kept so views compile

    // MeshCore networks use 1-, 2-, or 4-byte pubkey hashes in paths.
    pathHashBytes: 1,

    // Features the daemon can back today. Everything else is hidden, not faked.
    features: {
      telemetry: false,
      pathEdit: false,
      addContact: false,
      roomAuth: true,
      channelCreate: false,
      manage: true,
    },

    /* ---------- helpers ---------- */

    contactType: function (contact) {
      return CONTACT_TYPE[contact && contact.type] || CONTACT_TYPE[1];
    },

    getContact: function (publicKey) {
      var key = text(publicKey);
      if (!key) return null;
      var exact = this.contacts.find(function (c) { return c.public_key === key; });
      if (exact) return exact;
      var low = key.toLowerCase();
      return this.contacts.find(function (c) {
        return text(c.public_key).toLowerCase() === low;
      }) || null;
    },

    getChannel: function (id) {
      var key = text(id);
      return this.channels.find(function (c) { return c.id === key; }) || null;
    },

    isFav: function (publicKey) {
      return this.favorites.has(publicKey);
    },

    // Favorites live on the daemon so they follow the account across browsers
    // and devices. Flip locally first, then roll back if the write fails.
    toggleFav: function (publicKey) {
      var self = this;
      var key = text(publicKey);
      if (!key) return Promise.resolve({ ok: false, error: "No contact selected" });
      var was = this.favorites.has(key);
      if (was) this.favorites.delete(key);
      else this.favorites.add(key);
      return MW.api.setFavorite(key, !was).then(function (res) {
        var r = unwrap(res, "Could not save the favorite");
        if (!r.ok) {
          if (was) self.favorites.add(key);
          else self.favorites.delete(key);
        }
        return r;
      }, function (e) {
        if (was) self.favorites.add(key);
        else self.favorites.delete(key);
        return { ok: false, error: errText(e, "Could not save the favorite") };
      });
    },

    loadFavorites: function () {
      var self = this;
      return MW.api.favorites().then(function (r) {
        self.favorites = new Set((r && r.publicKeys) || []);
        return { ok: true };
      }, function (e) {
        return { ok: false, error: errText(e, "Could not load favorites") };
      });
    },

    canPing: function (contact) {
      return !!contact && (contact.type === 2 || contact.type === 3);
    },

    /* ---------- paths ---------- */

    setPathHashBytes: function (n) {
      this.pathHashBytes = n;
    },

    // Hash a contact contributes when used as a path hop.
    hopHash: function (publicKey) {
      return text(publicKey).slice(0, this.pathHashBytes * 2);
    },

    // Resolve a hop hash to a known contact (prefix match, any hash width).
    resolveHop: function (hash) {
      var h = text(hash).toLowerCase();
      if (!h) return null;
      return this.contacts.find(function (c) {
        return text(c.public_key).toLowerCase().indexOf(h) === 0;
      }) || null;
    },

    pathLabel: function (contact) {
      var p = contact && contact.path;
      if (!p || p.mode === "direct" || (p.mode === "manual" && !p.hops.length)) return "Direct";
      if (p.mode === "flood") return "Flood";
      return p.hops.length + (p.hops.length === 1 ? " hop" : " hops");
    },

    /* ---------- lifecycle ---------- */

    // First load + WebSocket connect. Called once from app.js.
    init: function () {
      var self = this;
      if (initPromise) return initPromise;
      this.loading = true;
      this.error = null;
      this.errorCode = null;
      initPromise = this.loadCore().then(function () {
        self.ready = true;
        self.connect();
        return { ok: !self.error, error: self.error };
      });
      return initPromise;
    },

    // Reload status/contacts/channels and clear the error.
    refresh: function () {
      var self = this;
      this.loading = true;
      this.error = null;
      this.errorCode = null;
      return this.loadCore().then(function () {
        self.ready = true;
        return { ok: !self.error, error: self.error };
      });
    },

    // The four parallel reads behind init() and refresh(). Never rejects: the
    // first failure becomes `error`, everything that did answer still lands.
    loadCore: function () {
      var self = this;
      var firstError = null;
      var firstCode = null;

      function failed(e, fallback) {
        if (!firstError) {
          firstError = errText(e, fallback);
          firstCode = (e && e.code) ? String(e.code) : null;
        }
      }

      var health = MW.api.health().then(function (h) {
        var s = MW.adapters.adaptStatus(h) || {};
        self.health = s;
        self.connection.daemon = !!s.daemon;
        self.connection.device = !!s.device;
      }, function (e) { failed(e, "Could not read the dashboard health"); });

      var status = MW.api.status().then(function (st) {
        st = st || {};
        self.account = {
          name: text(st.deviceName) || "Node",
          public_key: text(st.publicKey),
          role: text(st.role) || "Companion",
        };
        if (st.deviceConnected != null) self.connection.device = !!st.deviceConnected;
        self.daemonVersion = text(st.daemonVersion);
      }, function (e) { failed(e, "Could not read the node status"); });

      var contacts = this.reloadContacts().then(function (r) {
        if (!r.ok) failed(r.error, "Could not load contacts");
      });

      // Favorites are a preference, not core data: a daemon that cannot
      // answer must not turn the whole dashboard into an error screen.
      var favorites = this.loadFavorites().then(function () {});

      var channels = MW.api.channels().then(function (r) {
        self.channels = MW.adapters.adaptChannelsResponse(r) || [];
        return self.loadChannelPreviews();
      }, function (e) { failed(e, "Could not load channels"); });

      // Optional: the node's path hash width decides how pings are addressed.
      // A missing device must not turn into a global error.
      var deviceInfo = MW.api.deviceInfo().then(function (r) {
        self.deviceInfo = inlineJson(r);
        var mode = self.deviceInfo && self.deviceInfo.path_hash_mode;
        if (mode != null && mode >= 0 && mode <= 2) self.pathHashBytes = mode + 1;
      }, function () {});

      return Promise.all([health, status, contacts, favorites, channels, deviceInfo]).then(function () {
        self.loading = false;
        self.error = firstError;
        self.errorCode = firstCode;
        return { ok: !firstError, error: firstError };
      });
    },

    // Latest row per channel so the channel list shows a preview before a
    // thread is opened. Failures are ignored: the preview is optional.
    loadChannelPreviews: function () {
      var self = this;
      var list = this.channels || [];
      return Promise.all(list.map(function (c) {
        return MW.api.messages({ channelIdx: c.slot, limit: 1 }).then(function (r) {
          var rows = MW.adapters.adaptMessagesResponse(r, self.channels) || [];
          if (rows.length) self.mergeMessages("channel", c.id, rows);
        }, function () {});
      }));
    },

    reloadContacts: function () {
      var self = this;
      return MW.api.contacts({ limit: 1000 }).then(function (r) {
        var res = MW.adapters.adaptContactsResponse(r) || {};
        self.contacts = res.contacts || [];
        self.contactsTotal = res.total || self.contacts.length;
        return { ok: true };
      }, function (e) {
        return { ok: false, error: errText(e, "Could not load contacts") };
      });
    },

    /* ---------- websocket ---------- */

    connect: function () {
      var self = this;
      if (wsHandle) return;
      wsHandle = MW.api.connect({
        onStatus: function (s) { self.onStatus(s); },
        onEvent: function (e) { self.onEvent(e); },
        onOpen: function () {
          self.connection.ws = true;
          if (wsOpenedOnce) {
            // Events were lost while the socket was down: catch up.
            self.refresh();
            self.refreshThreads();
          }
          wsOpenedOnce = true;
        },
        onClose: function () { self.connection.ws = false; },
      });
    },

    onStatus: function (s) {
      var st = (s && s.status) ? s.status : (s || {});
      var wasDaemon = this.connection.daemon;
      this.connection.daemon = !!st.daemon;
      this.connection.device = !!st.device;
      this.connection.ws = true;
      if (!wasDaemon && this.connection.daemon) this.refresh();
    },

    onEvent: function (e) {
      if (!e || typeof e !== "object") return;
      var type = text(e.type || (e.event && e.event.type));
      if (!type) return;

      if (isEvent(MESSAGE_EVENTS, type)) {
        var payload = e.payloadJson || e.payload || {};
        this.refreshEventThreads(type, payload);
        return;
      }
      if (isEvent(CONTACT_EVENTS, type)) this.scheduleContactsRefresh();
      // Anything else is ignored.
    },

    // Refetch the thread(s) a message-ish event belongs to. When the payload
    // does not name a peer, every open thread is refetched — low volume, and
    // correctness beats guessing.
    refreshEventThreads: function (type, payload) {
      var targets = [];
      var channelPeer = this.channelIdFor(payload);
      if (channelPeer) {
        targets.push({ scope: "channel", peer: channelPeer });
      } else {
        var peer = text(payload.pubkey_prefix || payload.publicKey || payload.peer || payload.destination);
        if (peer) targets.push({ scope: "contact", peer: peer });
      }
      if (!targets.length) targets = this.activeThreads();
      for (var i = 0; i < targets.length; i++) {
        this.loadThread(targets[i].scope, targets[i].peer);
      }
    },

    channelIdFor: function (payload) {
      if (!payload) return null;
      var idx = payload.channel_idx != null ? payload.channel_idx : payload.channelIdx;
      if (idx != null) {
        var n = Number(idx);
        var bySlot = this.channels.find(function (c) { return c.slot === n; });
        return bySlot ? bySlot.id : "ch-slot-" + n;
      }
      var id = payload.channel_id != null ? payload.channel_id : payload.channelId;
      if (id != null && Number(id) !== 0) {
        return "ch-" + id;
      }
      return null;
    },

    // Every thread anyone has asked for, one entry per thread object.
    activeThreads: function () {
      var seen = [];
      var out = [];
      var keys = Object.keys(this.threads);
      for (var i = 0; i < keys.length; i++) {
        var t = this.threads[keys[i]];
        if (!t || seen.indexOf(t) !== -1) continue;
        seen.push(t);
        var key = keys[i];
        var cut = key.indexOf(":");
        if (cut < 0) continue;
        out.push({ scope: key.slice(0, cut), peer: key.slice(cut + 1) });
      }
      return out;
    },

    refreshThreads: function () {
      var targets = this.activeThreads();
      for (var i = 0; i < targets.length; i++) {
        this.loadThread(targets[i].scope, targets[i].peer);
      }
    },

    scheduleContactsRefresh: function () {
      var self = this;
      if (contactsTimer) return;
      contactsTimer = setTimeout(function () {
        contactsTimer = null;
        self.reloadContacts();
      }, 500);
    },

    /* ---------- threads ---------- */

    // Contacts are matched case-insensitively (adapters lowercase message
    // peers) and resolved back to the stored public key.
    canonicalPeer: function (scope, peer) {
      var p = text(peer);
      if (scope !== "contact") return p;
      var c = this.getContact(p);
      return c ? text(c.public_key) : p;
    },

    threadKey: function (scope, peer) {
      return scope + ":" + this.canonicalPeer(scope, peer);
    },

    // Fetch one thread's messages and merge them into store.messages.
    loadThread: function (scope, peer) {
      var self = this;
      scope = scope === "channel" ? "channel" : "contact";
      var rawPeer = text(peer);
      var canonical = this.canonicalPeer(scope, rawPeer);
      var key = scope + ":" + canonical;

      var t = this.threads[key];
      if (!t) {
        t = { loading: false, error: null, loaded: false };
        this.threads[key] = t;
      }
      // Alias under the raw peer so a view keying by the route param finds it.
      var rawKey = scope + ":" + rawPeer;
      if (rawKey !== key && !this.threads[rawKey]) this.threads[rawKey] = t;

      var params;
      if (scope === "channel") {
        var ch = this.getChannel(canonical);
        if (!ch) {
          t.loading = false;
          t.error = "Unknown channel";
          return Promise.resolve({ ok: false, error: t.error });
        }
        params = { channelIdx: ch.slot, limit: 200 };
      } else {
        if (!canonical) {
          t.loading = false;
          t.error = "No contact selected";
          return Promise.resolve({ ok: false, error: t.error });
        }
        params = { peer: canonical, limit: 200 };
      }

      t.loading = true;
      t.error = null;

      return MW.api.messages(params).then(function (r) {
        var incoming = MW.adapters.adaptMessagesResponse(r, self.channels) || [];
        self.mergeMessages(scope, canonical, incoming);
        t.loading = false;
        t.loaded = true;
        t.error = null;
        return { ok: true };
      }, function (e) {
        t.loading = false;
        t.error = errText(e, "Could not load messages");
        return { ok: false, error: t.error };
      });
    },

    // Merge a thread's server rows into store.messages, deduping by id, and
    // retire optimistic rows the server has now confirmed.
    mergeMessages: function (scope, peer, incoming) {
      var list = this.messages;
      var byId = {};
      var i;
      for (i = 0; i < list.length; i++) {
        if (list[i] && list[i].id != null) byId[list[i].id] = i;
      }

      for (i = 0; i < incoming.length; i++) {
        var m = incoming[i];
        if (!m) continue;
        if (m.id != null && byId[m.id] !== undefined) {
          list[byId[m.id]] = m; // server copy wins
        } else {
          list.push(m);
          if (m.id != null) byId[m.id] = list.length - 1;
        }
      }

      for (var j = list.length - 1; j >= 0; j--) {
        var row = list[j];
        if (!row || !row.local) continue;
        if (row.scope !== scope || !samePeer(row.peer, peer)) continue;
        var confirmed = incoming.some(function (m) {
          return m && m.dir === row.dir && m.text === row.text;
        });
        if (confirmed) list.splice(j, 1);
      }
    },

    removeRow: function (row) {
      var i = this.messages.indexOf(row);
      if (i !== -1) this.messages.splice(i, 1);
    },

    messagesFor: function (scope, peer) {
      return this.messages
        .filter(function (m) { return m.scope === scope && samePeer(m.peer, peer); })
        .sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    },

    // Remote-admin CLI traffic (commands and their replies) is stored in the
    // same contact thread so the admin console survives a reload, but it is
    // not chat: the conversation and the list previews leave it out.
    chatMessagesFor: function (scope, peer) {
      return this.messagesFor(scope, peer).filter(function (m) {
        return m.txtType !== 1 && m.txtType !== 3;
      });
    },

    lastMessage: function (scope, peer) {
      var list = this.chatMessagesFor(scope, peer);
      return list.length ? list[list.length - 1] : null;
    },

    // Latest message timestamp per channel, in one pass over the message
    // list. The channel list is ordered by this, so it must not sort per
    // channel (there are ~90k rows in the store).
    channelActivity: function () {
      var out = {};
      var list = this.messages || [];
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        if (!m || m.scope !== "channel") continue;
        var ts = m.ts || 0;
        if (!Object.prototype.hasOwnProperty.call(out, m.peer) || ts > out[m.peer]) {
          out[m.peer] = ts;
        }
      }
      return out;
    },

    markChannelRead: function (id) {
      var c = this.getChannel(id);
      if (c) c.unread = 0;
    },

    /* ---------- actions ---------- */

    // Optimistic send, then reconcile the thread from the server.
    sendMessage: function (scope, peer, body) {
      var self = this;
      scope = scope === "channel" ? "channel" : "contact";
      var msg = text(body);
      if (!msg.trim()) return Promise.resolve({ ok: false, error: "Nothing to send" });

      var canonical = this.canonicalPeer(scope, peer);
      var channel = scope === "channel" ? this.getChannel(canonical) : null;
      if (scope === "channel" && !channel) {
        return Promise.resolve({ ok: false, error: "Unknown channel" });
      }
      if (scope === "contact" && !canonical) {
        return Promise.resolve({ ok: false, error: "No contact selected" });
      }

      var key = "local-" + (++localSeq);
      var row = {
        id: key,
        key: key,
        local: true,
        pending: true,
        scope: scope,
        peer: canonical,
        dir: "out",
        text: msg,
        ts: Math.floor(Date.now() / 1000),
        channel_idx: channel ? channel.slot : null,
        channel_id: channel ? channel.id : null,
        acked: false,
        snr: null,
        sender: null,
      };
      this.messages.push(row);
      if (channel) channel.unread = 0;

      var req = scope === "channel"
        ? MW.api.sendChannelMessage(channel.slot, msg)
        : MW.api.sendMessage(canonical, msg);

      return req.then(function (res) {
        if (res && res.ok === false) {
          self.removeRow(row);
          return { ok: false, error: errText(res.error, "The device did not accept the message") };
        }
        row.pending = false; // accepted; the server copy replaces it on merge
        return self.loadThread(scope, canonical).then(function () { return { ok: true }; });
      }, function (e) {
        self.removeRow(row);
        return { ok: false, error: errText(e, "Could not send the message") };
      });
    },

    ping: function (publicKey) {
      var self = this;
      var key = text(publicKey);
      if (!key) return Promise.resolve({ ok: false, error: "No contact selected" });
      if (this.pings[key] && this.pings[key].state === "busy") {
        return Promise.resolve({ ok: false, error: "A ping is already running" });
      }
      this.pings[key] = { state: "busy", ms: null };

      return MW.api.ping(key, this.pathHashBytes).then(function (res) {
        if (res && res.ok === false) {
          self.pings[key] = { state: "idle", ms: null };
          return { ok: false, error: errText(res.error, "Ping failed") };
        }
        var raw = res && res.elapsedMs != null ? res.elapsedMs
          : (res && res.elapsed_ms != null ? res.elapsed_ms : null);
        var ms = raw == null ? null : Math.round(raw);
        self.pings[key] = { state: "done", ms: ms };
        setTimeout(function () {
          var p = self.pings[key];
          if (p && p.state === "done") self.pings[key] = { state: "idle", ms: null };
        }, 4000);
        return { ok: true, ms: ms };
      }, function (e) {
        self.pings[key] = { state: "idle", ms: null };
        return { ok: false, error: pingError(e) };
      });
    },

    /* ---------- device configuration (Settings) ---------- */

    // Read the node's live configuration. Self/info are required; battery and
    // stats are optional readouts and never fail the load.
    loadDevice: function () {
      var self = this;
      this.deviceLoading = true;
      this.deviceError = null;

      function required(promise, assign) {
        return promise.then(function (res) {
          assign(inlineJson(res));
        }, function (e) {
          throw e;
        });
      }

      var calls = [
        required(MW.api.deviceSelf(), function (v) { self.deviceSelf = v; }),
        required(MW.api.deviceInfo(), function (v) {
          self.deviceInfo = v;
          // path_hash_mode 0/1/2 means 1/2/4-byte hashes.
          var mode = v && v.path_hash_mode;
          if (mode != null && mode >= 0 && mode <= 2) self.pathHashBytes = mode + 1;
        }),
        MW.api.battery().then(function (res) { self.deviceBattery = inlineJson(res); }, function () {}),
        MW.api.deviceStats().then(function (res) { self.deviceStats = inlineJson(res); }, function () {}),
      ];

      return Promise.all(calls).then(function () {
        self.deviceLoading = false;
        self.deviceLoaded = true;
        return { ok: true };
      }, function (e) {
        self.deviceLoading = false;
        self.deviceError = errText(e, "Could not read the node settings");
        return { ok: false, error: self.deviceError };
      });
    },

    // Each setter returns {ok, error} and reloads the device readout on success.
    deviceCommand: function (call, fallback, reload) {
      var self = this;
      return call().then(function (res) {
        var r = unwrap(res, fallback);
        if (!r.ok) return r;
        if (reload === false) return r;
        return self.loadDevice().then(function () { return r; });
      }, function (e) {
        return { ok: false, error: deviceErrorText(e, fallback) };
      });
    },

    setName: function (name) {
      var v = text(name).trim();
      if (!v) return Promise.resolve({ ok: false, error: "Enter a node name" });
      return this.deviceCommand(function () { return MW.api.setName(v); },
        "The device refused the name");
    },

    // Radio parameters and TX power are one form on the device, so save them
    // together and reload once.
    saveRadioSettings: function (radio, txPower) {
      var self = this;
      radio = radio || {};
      return MW.api.setRadio({ freq: radio.freq, bw: radio.bw, sf: radio.sf, cr: radio.cr })
        .then(function (res) {
          var r = unwrap(res, "The device refused the radio settings");
          if (!r.ok) return r;
          return MW.api.setTxPower(txPower).then(function (res2) {
            var r2 = unwrap(res2, "The device refused the transmit power");
            if (!r2.ok) return r2;
            return self.loadDevice().then(function () { return { ok: true }; });
          });
        })
        .then(null, function (e) {
          return { ok: false, error: deviceErrorText(e, "The radio settings were not saved") };
        });
    },

    setCoords: function (lat, lon) {
      return this.deviceCommand(function () { return MW.api.setCoords(lat, lon); },
        "The device refused the position");
    },

    syncTime: function () {
      // 0 tells the daemon to stamp its own clock. The firmware refuses a time
      // that is not later than the node's own clock, so explain that refusal.
      var self = this;
      return MW.api.setTime(0).then(function (res) {
        var r = unwrap(res, "The device refused the clock update");
        if (!r.ok) {
          if (/ERR_CODE_ILLEGAL_ARG/.test(String(res && res.error))) {
            r.error = "The node rejected the time. Its clock may already be ahead of the daemon's.";
          }
          return r;
        }
        return self.loadDevice().then(function () { return r; });
      }, function (e) {
        return { ok: false, error: deviceErrorText(e, "The clock was not updated") };
      });
    },

    reboot: function () {
      // The node drops off the link, so do not try to reload it right away.
      return this.deviceCommand(function () { return MW.api.reboot(); },
        "The reboot command was not accepted", false);
    },

    advertise: function (mode) {
      return MW.api.advert(mode === "flood").then(function (res) {
        return unwrap(res, "The device refused the advert");
      }, function (e) {
        return { ok: false, error: errText(e, "Could not send the advert") };
      });
    },

    removeContact: function (publicKey) {
      var self = this;
      var key = text(publicKey);
      if (!key) return Promise.resolve({ ok: false, error: "No contact selected" });
      return MW.api.removeContact(key).then(function (res) {
        var r = unwrap(res, "The device refused to remove the contact");
        if (!r.ok) return r;
        // The daemon archives contacts rather than erasing them, so let the
        // list say what is left instead of assuming it is gone.
        if (self.favorites.has(key)) {
          self.favorites.delete(key);
          MW.api.setFavorite(key, false).catch(function () {});
        }
        delete self.pings[key];
        delete self.roomAuth[key];
        delete self.telemetry[key];
        return self.reloadContacts().then(function () { return r; });
      }, function (e) {
        return { ok: false, error: errText(e, "Could not remove the contact") };
      });
    },

    syncContacts: function () {
      var self = this;
      return MW.api.syncContacts().then(function (res) {
        var r = unwrap(res, "The device refused to sync contacts");
        if (!r.ok) return r;
        return self.reloadContacts().then(function () { return r; });
      }, function (e) {
        return { ok: false, error: errText(e, "Could not sync contacts") };
      });
    },

    setTheme: function (theme) {
      this.theme = theme;
      localStorage.setItem("mw-theme", theme);
      document.documentElement.dataset.theme = theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", theme === "dark" ? "#0a0e17" : "#eef1f8");
    },

    logout: function () {
      // No session to end yet; the token lives in Settings.
      MW.router.push("/settings");
    },

    /* ---------- unbacked features: stubs so views still compile ---------- */

    telemetryFor: function () {
      return { password: null, history: [] };
    },

    lastTelemetry: function () {
      return null;
    },

    fetchTelemetry: function (publicKey, password, remember, done) {
      if (typeof done === "function") done(false);
      return Promise.resolve(false);
    },

    forgetTelemetryPassword: function () {
      return false;
    },

    isRoomAuthed: function (publicKey) {
      return !!this.roomAuth[text(publicKey).toLowerCase()];
    },

    authRoom: function (publicKey, password) {
      var self = this;
      var key = text(publicKey).toLowerCase();
      if (!key) return Promise.resolve({ ok: false, error: "No contact selected" });
      return MW.api.roomLogin(key, password).then(function (res) {
        var r = unwrap(res, "The room server refused the password");
        if (r.ok) self.roomAuth[key] = { at: Date.now() };
        return r;
      }, function (e) {
        return { ok: false, error: errText(e, "Could not reach the room server") };
      });
    },

    roomLogout: function (publicKey) {
      var self = this;
      var key = text(publicKey).toLowerCase();
      return MW.api.roomLogout(key).then(function (res) {
        delete self.roomAuth[key];
        return unwrap(res, "The room server refused the logout");
      }, function (e) {
        return { ok: false, error: errText(e, "Could not reach the room server") };
      });
    },

    // A CLI line to a repeater or room server. The reply arrives as an
    // ordinary contact message with txt_type CLI_DATA, so the console just
    // reads the thread.
    sendRepeaterCommand: function (publicKey, command) {
      var self = this;
      var key = text(publicKey);
      var cmd = text(command).trim();
      if (!key || !cmd) return Promise.resolve({ ok: false, error: "Nothing to send" });
      return MW.api.sendRepeaterCommand(key, cmd).then(function (res) {
        var r = unwrap(res, "The node refused the command");
        if (r.ok) self.loadThread("contact", key);
        return r;
      }, function (e) {
        return { ok: false, error: errText(e, "Could not send the command") };
      });
    },

    /* ---------- remote admin ---------- */

    isAdminAuthed: function (publicKey) {
      return !!this.adminAuth[text(publicKey).toLowerCase()];
    },

    adminLogin: function (publicKey, password) {
      var self = this;
      var key = text(publicKey).toLowerCase();
      if (!key) return Promise.resolve({ ok: false, error: "No contact selected" });
      return MW.api.roomLogin(key, password).then(function (res) {
        var r = unwrap(res, "The node refused the password");
        if (r.ok) {
          var info = inlineJson(res);
          self.adminAuth[key] = { at: Date.now(), info: info || null };
          saveAdminAuth(self.adminAuth);
        }
        return r;
      }, function (e) {
        return { ok: false, error: errText(e, "Could not reach the node") };
      });
    },

    adminLogout: function (publicKey) {
      var self = this;
      var key = text(publicKey).toLowerCase();
      delete self.adminAuth[key];
      saveAdminAuth(self.adminAuth);
      return MW.api.roomLogout(key).then(function (res) {
        return unwrap(res, "The node refused the logout");
      }, function (e) {
        return { ok: false, error: errText(e, "Could not reach the node") };
      });
    },

    // One CLI line and the node's answer. The reply is an ordinary inbound
    // message, so only one command per contact can be in flight at a time or
    // the answers would be indistinguishable. Commands queue behind each other.
    adminCommand: function (publicKey, command, timeoutMs) {
      var self = this;
      var key = text(publicKey);
      var cmd = text(command).trim();
      if (!key || !cmd) return Promise.resolve({ ok: false, error: "Nothing to send" });
      var run = function () { return self._adminCommandOnce(key, cmd, timeoutMs); };
      var prev = adminQueues[key] || Promise.resolve();
      var next = prev.then(run, run);
      adminQueues[key] = next;
      return next;
    },

    _adminCommandOnce: function (key, cmd, timeoutMs) {
      var self = this;
      // The reply arrives as a live event, so the socket has to be up before
      // the command goes out or the answer is missed. Wait for it, then load
      // the thread: the "before" mark has to include everything already on the
      // node's side, or an old reply would be read as this one.
      return this.waitForSocket(6000).then(function () {
        return self.loadThread("contact", key);
      }).then(function () {
        var before = self.maxMessageId("contact", key);
        return self.sendRepeaterCommand(key, cmd).then(function (r) {
          if (!r.ok) return r;
          return self.waitForCliReply(key, before, timeoutMs || 25000);
        });
      });
    },

    waitForSocket: function (timeoutMs) {
      var self = this;
      return new Promise(function (resolve) {
        if (self.connection && self.connection.ws) { resolve(true); return; }
        var started = Date.now();
        var timer = setInterval(function () {
          if (self.connection && self.connection.ws) {
            clearInterval(timer);
            resolve(true);
            return;
          }
          if (Date.now() - started > (timeoutMs || 5000)) {
            clearInterval(timer);
            resolve(false);
          }
        }, 100);
      });
    },

    maxMessageId: function (scope, peer) {
      var rows = this.messagesFor(scope, peer);
      var max = 0;
      for (var i = 0; i < rows.length; i++) {
        var id = Number(rows[i].id) || 0;
        if (id > max) max = id;
      }
      return max;
    },

    // A node answers a CLI line with a contact message whose txt_type is
    // CLI_DATA (1) or CLI_CMD (3). Wait for the first inbound one newer than
    // the command we just sent.
    waitForCliReply: function (key, before, timeoutMs) {
      var self = this;
      return new Promise(function (resolve) {
        var started = Date.now();
        var timer = setInterval(function () {
          var rows = self.messagesFor("contact", key);
          for (var i = rows.length - 1; i >= 0; i--) {
            var m = rows[i];
            if (m.dir !== "in") continue;
            if ((Number(m.id) || 0) <= before) continue;
            if (m.txtType !== 1 && m.txtType !== 3) continue;
            clearInterval(timer);
            resolve({ ok: true, reply: text(m.text), message: m });
            return;
          }
          if (Date.now() - started > timeoutMs) {
            clearInterval(timer);
            resolve({ ok: false, error: "no reply from the node" });
          }
        }, 250);
      });
    },

    // "get <key>" answers "> value". Returns the raw line too, so a caller can
    // show what the node actually said when the value does not parse.
    adminGet: function (publicKey, variable, timeoutMs) {
      return this.adminCommand(publicKey, "get " + variable, timeoutMs).then(function (r) {
        if (!r.ok) return r;
        var raw = text(r.reply);
        var m = /^>\s?(.*)$/m.exec(raw);
        if (!m) {
          // "??: key" and "Error: ..." mean the node does not know the
          // variable, so report what it actually said.
          return { ok: false, error: raw.trim() || "no answer", unsupported: true };
        }
        return { ok: true, raw: raw, value: m[1].trim() };
      });
    },

    adminSet: function (publicKey, variable, value, timeoutMs) {
      return this.adminCommand(publicKey, "set " + variable + " " + value, timeoutMs).then(function (r) {
        if (!r.ok) return r;
        var raw = text(r.reply).trim();
        if (/^err/i.test(raw)) return { ok: false, error: raw, raw: raw };
        return { ok: true, raw: raw };
      });
    },

    setPath: function () {
      return false;
    },

    addContact: function () {
      return null;
    },

    addPrivateChannel: function () {
      return null;
    },

    joinPublicChannel: function () {
      return null;
    },
  });

  /* ---------- time helpers shared across views ---------- */

  store.timeAgo = function (ts) {
    var s = Math.max(1, Math.floor(Date.now() / 1000) - ts);
    if (s < 60) return "now";
    if (s < 3600) return Math.floor(s / 60) + "m";
    if (s < 86400) return Math.floor(s / 3600) + "h";
    return Math.floor(s / 86400) + "d";
  };

  store.timeOfDay = function (ts) {
    return new Date(ts * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  };

  store.dayLabel = function (ts) {
    var d = new Date(ts * 1000), today = new Date();
    var sameDay = d.toDateString() === today.toDateString();
    if (sameDay) return "Today";
    var y = new Date(today); y.setDate(y.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  };

  MW.store = store;
  document.documentElement.dataset.theme = store.theme;
})();
