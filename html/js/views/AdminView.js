/* Remote admin for a repeater or room server.

   MeshCore remote admin is a CLI carried over text messages: a command goes
   out as a CLI_DATA message and the node answers with a CLI_DATA message the
   daemon records like any other. Everything here is a form over that: a field
   is `get <key>` when read and `set <key> <value>` when saved, and the store
   pairs each answer with the command that asked for it (store.adminCommand).

   The node gates its CLI behind the admin password, so the pane opens on a
   login gate until store.isAdminAuthed(key). The login lives on the node; the
   store only remembers that this tab logged in. */

(function () {
  window.MW = window.MW || {};
  MW.views = MW.views || {};

  // TxtType values that carry remote-admin traffic.
  var CLI_TYPES = { 1: 1, 3: 1 }; // CLI_DATA, CLI_CMD

  var TABS = [
    { id: "status",   label: "Status",   icon: "activity" },
    { id: "node",     label: "Node",     icon: "radio-tower" },
    { id: "radio",    label: "Radio",    icon: "radio" },
    { id: "advert",   label: "Advert",   icon: "satellite-dish" },
    { id: "access",   label: "Access",   icon: "key-round" },
    { id: "acl",      label: "ACL",      icon: "users" },
    { id: "regions",  label: "Regions",  icon: "globe" },
    { id: "advanced", label: "Advanced", icon: "sliders-horizontal" },
    { id: "console",  label: "Console",  icon: "hash" },
  ];

  // Variables the node answers as on/off, and as 0/1. Everything else is
  // passed through as the string the node printed.
  var ONOFF = { repeat: 1, "allow.read.only": 1, cad: 1, "radio.rxgain": 1 };
  var ZEROONE = { "multi.acks": 1 };

  var FIELDS = {
    node: [
      { key: "name", label: "Node name", type: "text", hint: "Shown in adverts and to clients." },
      { key: "lat", label: "Latitude", type: "number", step: "0.00001", min: -90, max: 90 },
      { key: "lon", label: "Longitude", type: "number", step: "0.00001", min: -180, max: 180 },
      { key: "owner.info", label: "Owner info", type: "textarea", hint: "Free text shown to clients. 119 bytes max." },
    ],
    radio: [
      { key: "radio", label: "Radio", type: "radio" },
      { key: "tx", label: "TX power (dBm)", type: "number", step: "1", min: 0, max: 30 },
      { key: "af", label: "Airtime factor", type: "number", step: "0.1", min: 0, max: 9 },
    ],
    advert: [
      { key: "advert.interval", label: "Advert interval (minutes)", type: "number", step: "1", hint: "0 turns local adverts off." },
      { key: "flood.advert.interval", label: "Flood advert interval (hours)", type: "number", step: "1" },
      { key: "flood.max", label: "Flood max hops", type: "number", step: "1", min: 0, max: 64 },
      { key: "flood.max.unscoped", label: "Flood max unscoped", type: "number", step: "1", min: 0, max: 64 },
      { key: "flood.max.advert", label: "Flood max advert", type: "number", step: "1", min: 0, max: 64 },
      { key: "advert.loc", label: "Advert location", type: "select", options: ["none", "prefs", "share"] },
    ],
    access: [
      { key: "guest.password", label: "Guest password", type: "text", hint: "Lets clients read the node." },
      { key: "ro.password", label: "Read-only password", type: "text" },
      { key: "allow.read.only", label: "Allow read-only clients", type: "toggle" },
      { key: "repeat", label: "Repeat packets", type: "toggle", hint: "Off turns the node into a leaf." },
    ],
    advanced: [
      { key: "loop.detect", label: "Loop detection", type: "select", options: ["off", "minimal", "moderate", "strict"] },
      { key: "path.hash.mode", label: "Path hash mode", type: "select", options: ["0", "1", "2"] },
      { key: "int.thresh", label: "Interference threshold", type: "number", step: "1" },
      { key: "agc.reset.interval", label: "AGC reset interval (s)", type: "number", step: "1" },
      { key: "rxdelay", label: "RX delay", type: "number", step: "0.1" },
      { key: "txdelay", label: "TX delay", type: "number", step: "0.1" },
      { key: "direct.txdelay", label: "Direct TX delay", type: "number", step: "0.1" },
      { key: "multi.acks", label: "Multi-ACKs", type: "toggle" },
      { key: "cad", label: "CAD", type: "toggle" },
      { key: "radio.rxgain", label: "RX boosted gain", type: "toggle" },
      { key: "adc.multiplier", label: "ADC multiplier", type: "number", step: "0.001" },
    ],
  };

  // Raw commands for the status tab, in order.
  var STATUS_READS = [
    { key: "ver", cmd: "ver" },
    { key: "role", cmd: "get role" },
    { key: "public.key", cmd: "get public.key" },
    { key: "clock", cmd: "clock" },
    { key: "board", cmd: "board" },
    { key: "neighbors", cmd: "neighbors" },
  ];

  // Variables each tab reads, in order. Status is raw commands, not `get`.
  var TAB_READS = {
    status: ["ver", "role", "public.key", "clock", "board", "neighbors"],
    node: ["name", "lat", "lon", "owner.info"],
    radio: ["radio", "tx", "af"],
    advert: ["advert.interval", "flood.advert.interval", "flood.max", "flood.max.unscoped", "flood.max.advert", "advert.loc"],
    access: ["guest.password", "ro.password", "allow.read.only", "repeat"],
    advanced: ["loop.detect", "path.hash.mode", "int.thresh", "agc.reset.interval", "rxdelay", "txdelay", "direct.txdelay", "multi.acks", "cad", "radio.rxgain", "adc.multiplier"],
  };

  var ROLES = [
    { value: 1, label: "Read only" },
    { value: 2, label: "Read / write" },
    { value: 3, label: "Admin" },
  ];

  var QUICK = [
    { label: "Status", cmd: "status" },
    { label: "Neighbours", cmd: "neighbors" },
    { label: "ACL", cmd: "get acl" },
    { label: "Regions", cmd: "region" },
    { label: "Clock", cmd: "clock" },
    { label: "Version", cmd: "ver" },
    { label: "Help", cmd: "help" },
  ];

  /* ---------- parsing ---------- */

  function parseRadio(value) {
    var parts = String(value == null ? "" : value).split(",");
    if (parts.length !== 4) return null;
    return {
      freq: parts[0].trim(),
      bw: parts[1].trim(),
      sf: parts[2].trim(),
      cr: parts[3].trim(),
    };
  }

  // "get acl" prints a header then one "PP <64 hex>" line per client, where PP
  // is the permission byte in hex and its low two bits are the role.
  function parseAcl(text) {
    var out = [];
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i++) {
      var m = /^\s*([0-9a-fA-F]{1,2})\s+([0-9a-fA-F]{64})\s*$/.exec(lines[i]);
      if (!m) continue;
      out.push({ perms: parseInt(m[1], 16) & 3, pubkey: m[2].toLowerCase() });
    }
    return out;
  }

  // "region" prints an indented tree: depth is the indent, a trailing "^"
  // marks the home region and a trailing " F" means flood is allowed.
  function parseRegions(text) {
    var out = [];
    var parentAtDepth = [];
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line.trim()) continue;
      var depth = line.length - line.replace(/^ +/, "").length;
      var name = line.trim();
      var flood = false;
      var home = false;
      if (/ F$/.test(name)) { flood = true; name = name.slice(0, -2).trim(); }
      if (/\^$/.test(name)) { home = true; name = name.slice(0, -1); }
      if (!name) continue;
      parentAtDepth[depth] = name;
      out.push({
        name: name,
        depth: depth,
        parent: depth === 0 ? null : (parentAtDepth[depth - 1] || "*"),
        flood: flood,
        home: home,
      });
    }
    return out;
  }

  function regionScope(text, label) {
    var s = String(text || "").trim();
    var i = s.toLowerCase().indexOf(label.toLowerCase());
    if (i === -1) return null;
    var v = s.substring(i + label.length).trim();
    if (!v || v === "<null>") return null;
    return v;
  }

  function toBool(key, v) {
    if (ONOFF[key]) return v === "on" || v === true || v === 1 || v === "1";
    if (ZEROONE[key]) return v === "1" || v === 1 || v === true;
    return v;
  }

  function fromBool(key, v) {
    if (ONOFF[key]) return v ? "on" : "off";
    if (ZEROONE[key]) return v ? "1" : "0";
    return v;
  }

  MW.views.AdminView = {
    name: "MwAdmin",
    props: { contact: { type: Object, required: true } },
    data: function () {
      return {
        store: MW.store,
        tabs: TABS,
        roles: ROLES,
        quick: QUICK,
        tab: "status",

        // login gate
        password: "",
        loginBusy: false,
        loginError: "",

        // per-tab read state
        loaded: {},
        loading: {},
        readProgress: "",

        // field values, keyed by variable name
        vars: { radio: { freq: "", bw: "", sf: "", cr: "" } },
        varsDevice: {},
        saving: {},
        notes: {},
        errors: {},
        unsupported: {},

        // status tab
        statusRaw: {},

        // acl tab
        acl: [],
        aclDevice: [],
        aclAddKey: "",
        aclAddRole: 2,
        aclSaving: false,

        // regions tab
        regions: [],
        regionHome: null,
        regionDefault: null,
        regionAddName: "",
        regionAddParent: "*",
        regionBusy: false,

        // console tab
        command: "",
        consoleBusy: false,
        consoleError: "",
      };
    },
    computed: {
      key_: function () {
        return this.contact.public_key;
      },
      title: function () {
        return this.contact.type === 3 ? "Room server" : "Repeater";
      },
      authed: function () {
        return this.store.isAdminAuthed(this.key_);
      },
      adminInfo: function () {
        var a = this.store.adminAuth[String(this.key_ || "").toLowerCase()];
        return a && a.info ? a.info : null;
      },
      adminRole: function () {
        var info = this.adminInfo;
        if (!info) return "Admin session";
        if (info.is_admin) return "Admin";
        var p = Number(info.permissions != null ? info.permissions : info.acl_permissions);
        if (p === 2) return "Read / write";
        if (p === 1) return "Read only";
        return "Guest";
      },
      fields: function () {
        return FIELDS[this.tab] || [];
      },
      visibleFields: function () {
        var self = this;
        return this.fields.filter(function (f) { return !self.unsupported[f.key]; });
      },
      tabError: function () {
        var self = this;
        var keys = TAB_READS[this.tab] || [];
        for (var i = 0; i < keys.length; i++) {
          if (self.errors[keys[i]]) return self.errors[keys[i]];
        }
        return "";
      },
      unsupportedNote: function () {
        var self = this;
        var names = [];
        this.fields.forEach(function (f) {
          if (self.unsupported[f.key]) names.push(f.label);
        });
        return names.join(", ");
      },
      // Commands and their replies, oldest first.
      log: function () {
        var rows = this.store.messagesFor("contact", this.key_);
        var out = [];
        for (var i = 0; i < rows.length; i++) {
          var m = rows[i];
          if (!CLI_TYPES[m.txtType]) continue;
          out.push({
            key: (m.id != null ? "m-" + m.id : "l-" + i),
            kind: m.dir === "out" ? "cmd" : "out",
            text: m.text,
            ts: m.ts,
          });
        }
        return out;
      },
      logCount: function () {
        return this.log.length;
      },
      canSend: function () {
        return !!this.command.trim() && !this.consoleBusy;
      },
      statusLines: function () {
        var out = [];
        var keys = ["ver", "role", "public.key", "clock", "board"];
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (this.statusRaw[k] != null) out.push({ key: k, text: this.statusRaw[k] });
        }
        return out;
      },
      // "neighbors" prints one "HASH8:distance:snr" line per neighbour.
      neighborRows: function () {
        var raw = this.statusRaw.neighbors;
        if (!raw) return [];
        var out = [];
        var lines = String(raw).split("\n");
        for (var i = 0; i < lines.length; i++) {
          var m = /^([0-9A-Fa-f]{8}):(-?\d+):(-?\d+)\s*$/.exec(lines[i]);
          if (!m) continue;
          var hash = m[1].toLowerCase();
          var name = "";
          var list = this.store.contacts || [];
          for (var j = 0; j < list.length; j++) {
            if (String(list[j].public_key || "").toLowerCase().indexOf(hash) === 0) {
              name = list[j].adv_name || "";
              break;
            }
          }
          out.push({ hash: m[1].toUpperCase(), name: name, dist: m[2], snr: m[3] });
        }
        return out;
      },
    },
    watch: {
      logCount: function () {
        this.scrollToEnd();
      },
    },
    mounted: function () {
      this.store.loadThread("contact", this.key_);
      if (this.authed) this.openTab(this.tab);
      this.scrollToEnd();
    },
    methods: {
      back: function () {
        this.$router.push("/contacts/" + this.key_);
      },
      scrollToEnd: function () {
        var self = this;
        this.$nextTick(function () {
          var el = self.$refs.log;
          if (el) el.scrollTop = el.scrollHeight;
        });
      },

      /* ---------- login gate ---------- */

      login: function () {
        var self = this;
        if (!this.password || this.loginBusy) return;
        this.loginBusy = true;
        this.loginError = "";
        this.store.adminLogin(this.key_, this.password).then(function (r) {
          self.loginBusy = false;
          if (!r.ok) {
            self.loginError = r.error || "The node refused the password";
            return;
          }
          self.password = "";
          self.openTab(self.tab);
        });
      },
      logout: function () {
        var self = this;
        this.store.adminLogout(this.key_).then(function () {
          self.loaded = {};
          self.vars = {};
          self.varsDevice = {};
          self.statusRaw = {};
          self.acl = [];
          self.aclDevice = [];
          self.regions = [];
        });
      },

      /* ---------- reading ---------- */

      openTab: function (id) {
        this.tab = id;
        if (id === "console") return;
        if (this.loaded[id] || this.loading[id]) return;
        this.readTab(id);
      },

      readTab: function (id, force) {
        var self = this;
        if (this.loading[id]) return;
        if (id === "acl") return this.readAcl();
        if (id === "regions") return this.readRegions();
        if (id === "console") return;
        var reads = id === "status" ? STATUS_READS : (TAB_READS[id] || []);
        if (!reads.length) return;
        if (force) {
          this.loaded[id] = false;
          this.errors = {};
          this.notes = {};
        }
        this.loading[id] = true;
        this.readProgress = "";
        var i = 0;
        var step = function () {
          if (i >= reads.length) {
            self.loading[id] = false;
            self.loaded[id] = true;
            self.readProgress = "";
            return;
          }
          var entry = reads[i];
          var key = id === "status" ? entry.key : entry;
          self.readProgress = "Reading " + (i + 1) + " of " + reads.length + "…";
          var p = id === "status"
            ? self.store.adminCommand(self.key_, entry.cmd)
            : self.store.adminGet(self.key_, key);
          p.then(function (r) {
            i++;
            if (!r.ok) {
              if (r.unsupported) {
                // Firmware that does not know the variable: skip it and keep
                // reading the rest of the tab.
                self.unsupported[key] = r.error || "not supported";
                step();
                return;
              }
              // No point asking the rest: the node is not answering.
              self.errors[key] = r.error || "no reply";
              self.loading[id] = false;
              self.loaded[id] = true;
              self.readProgress = "";
              return;
            }
            if (id === "status") {
              self.statusRaw[key] = r.reply;
            } else if (r.ok) {
              var v = r.value == null ? "" : r.value;
              if (key === "radio") {
                var parsed = parseRadio(v);
                if (parsed) {
                  self.vars.radio = parsed;
                  self.varsDevice.radio = { freq: parsed.freq, bw: parsed.bw, sf: parsed.sf, cr: parsed.cr };
                } else {
                  self.errors.radio = "The node answered: " + (r.raw || "(nothing)");
                }
              } else {
                var b = toBool(key, v);
                self.vars[key] = b;
                self.varsDevice[key] = b;
              }
            } else {
              self.errors[key] = r.error || "no reply";
            }
            step();
          });
        };
        step();
      },

      readAcl: function () {
        var self = this;
        this.loading.acl = true;
        this.readProgress = "Reading the access list…";
        this.store.adminCommand(this.key_, "get acl", 25000).then(function (r) {
          self.loading.acl = false;
          self.loaded.acl = true;
          self.readProgress = "";
          if (!r.ok) {
            self.errors.acl = r.error || "no reply";
            return;
          }
          var rawAcl = String(r.reply || "").trim();
          if (/^\?\?:/.test(rawAcl) || /^err/i.test(rawAcl)) {
            self.errors.acl = "This node does not support the access list (" + rawAcl + ").";
            self.acl = [];
            self.aclDevice = [];
            return;
          }
          self.acl = parseAcl(r.reply);
          self.aclDevice = self.acl.map(function (c) { return { pubkey: c.pubkey, perms: c.perms }; });
        });
      },

      readRegions: function () {
        var self = this;
        this.loading.regions = true;
        this.readProgress = "Reading the region tree…";
        this.store.adminCommand(this.key_, "region", 25000).then(function (r) {
          if (!r.ok) {
            self.loading.regions = false;
            self.loaded.regions = true;
            self.readProgress = "";
            self.errors.regions = r.error || "no reply";
            return;
          }
          self.regions = parseRegions(r.reply);
          self.store.adminCommand(self.key_, "region home", 25000).then(function (h) {
            if (h.ok) self.regionHome = regionScope(h.reply, "home is");
            return self.store.adminCommand(self.key_, "region default", 25000);
          }).then(function (d) {
            if (d && d.ok) self.regionDefault = regionScope(d.reply, "default scope is");
            self.loading.regions = false;
            self.loaded.regions = true;
            self.readProgress = "";
          });
        });
      },

      /* ---------- saving ---------- */

      dirty: function (key) {
        if (key === "radio") {
          if (!this.varsDevice.radio) return false;
          return JSON.stringify(this.vars.radio || null) !== JSON.stringify(this.varsDevice.radio || null);
        }
        return this.vars[key] !== this.varsDevice[key];
      },

      save: function (key) {
        var self = this;
        this.saving[key] = true;
        this.errors[key] = "";
        this.notes[key] = "";
        var value;
        if (key === "radio") {
          var r = this.vars.radio || {};
          value = [r.freq, r.bw, r.sf, r.cr].join(",");
        } else if (key === "owner.info") {
          value = String(this.vars[key] == null ? "" : this.vars[key]).replace(/\n/g, "|");
        } else {
          value = fromBool(key, this.vars[key]);
        }
        this.store.adminSet(this.key_, key, value).then(function (r) {
          self.saving[key] = false;
          if (!r.ok) {
            self.errors[key] = r.error || "The node refused the value";
            return;
          }
          if (key === "radio") {
            self.varsDevice.radio = { freq: self.vars.radio.freq, bw: self.vars.radio.bw, sf: self.vars.radio.sf, cr: self.vars.radio.cr };
          } else {
            self.varsDevice[key] = self.vars[key];
          }
          self.notes[key] = "Saved.";
          setTimeout(function () { self.notes[key] = ""; }, 3000);
        });
      },

      /* ---------- actions ---------- */

      runAction: function (cmd, label) {
        var self = this;
        this.notes.action = "";
        this.errors.action = "";
        this.store.adminCommand(this.key_, cmd, 20000).then(function (r) {
          if (!r.ok) {
            self.errors.action = r.error || "no reply";
            return;
          }
          self.notes.action = (label || cmd) + ": " + (r.reply || "ok").split("\n")[0];
          setTimeout(function () { self.notes.action = ""; }, 5000);
        });
      },

      setPassword: function () {
        var self = this;
        if (!this.password) return;
        this.saving.password = true;
        this.errors.password = "";
        this.notes.password = "";
        this.store.adminCommand(this.key_, "password " + this.password, 20000).then(function (r) {
          self.saving.password = false;
          if (!r.ok) {
            self.errors.password = r.error || "no reply";
            return;
          }
          self.password = "";
          self.notes.password = "Admin password changed.";
          setTimeout(function () { self.notes.password = ""; }, 4000);
        });
      },

      /* ---------- acl ---------- */

      aclAdd: function () {
        var key = (this.aclAddKey || "").trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(key)) {
          this.errors.acl = "A public key is 64 hex characters.";
          return;
        }
        this.errors.acl = "";
        this.acl.push({ pubkey: key, perms: Number(this.aclAddRole) || 1 });
        this.aclAddKey = "";
      },

      aclRemove: function (i) {
        this.acl.splice(i, 1);
      },

      aclDirty: function () {
        return JSON.stringify(this.acl) !== JSON.stringify(this.aclDevice);
      },

      saveAcl: function () {
        var self = this;
        var cmds = [];
        var prev = {};
        this.aclDevice.forEach(function (c) { prev[c.pubkey] = c.perms; });
        var kept = {};
        this.acl.forEach(function (c) {
          var k = String(c.pubkey || "").trim().toLowerCase();
          if (!/^[0-9a-f]{64}$/.test(k)) return;
          kept[k] = true;
          if (prev[k] !== c.perms) cmds.push("setperm " + k + " " + c.perms);
        });
        this.aclDevice.forEach(function (c) {
          if (!kept[c.pubkey]) cmds.push("setperm " + c.pubkey + " 0");
        });
        if (!cmds.length) return;
        this.aclSaving = true;
        this.errors.acl = "";
        var i = 0;
        var step = function () {
          if (i >= cmds.length) {
            self.aclSaving = false;
            self.notes.acl = "Access list saved.";
            setTimeout(function () { self.notes.acl = ""; }, 4000);
            self.readAcl();
            return;
          }
          self.readProgress = "Saving access list (" + (i + 1) + " of " + cmds.length + ")…";
          self.store.adminCommand(self.key_, cmds[i], 20000).then(function (r) {
            i++;
            if (!r.ok) {
              self.aclSaving = false;
              self.readProgress = "";
              self.errors.acl = r.error || "no reply";
              return;
            }
            step();
          });
        };
        step();
      },

      /* ---------- regions ---------- */

      regionRun: function (cmd, label) {
        var self = this;
        this.regionBusy = true;
        this.errors.regions = "";
        this.notes.regions = "";
        this.store.adminCommand(this.key_, cmd, 20000).then(function (r) {
          self.regionBusy = false;
          if (!r.ok) {
            self.errors.regions = r.error || "no reply";
            return;
          }
          if (/^err/i.test(String(r.reply || "").trim())) {
            self.errors.regions = String(r.reply).trim();
            return;
          }
          self.notes.regions = (label || cmd) + " ok";
          setTimeout(function () { self.notes.regions = ""; }, 4000);
          self.readRegions();
        });
      },

      regionAdd: function () {
        var name = (this.regionAddName || "").trim();
        if (!name) return;
        var parent = (this.regionAddParent || "*").trim();
        var cmd = "region put " + name + (parent && parent !== "*" ? " " + parent : "");
        this.regionAddName = "";
        this.regionRun(cmd, "Added " + name);
      },

      /* ---------- console ---------- */

      send: function (line) {
        var self = this;
        var cmd = (typeof line === "string" ? line : this.command).trim();
        if (!cmd || this.consoleBusy) return;
        this.consoleBusy = true;
        this.consoleError = "";
        if (typeof line !== "string") this.command = "";
        this.store.adminCommand(this.key_, cmd, 25000).then(function (r) {
          self.consoleBusy = false;
          if (!r.ok) self.consoleError = r.error || "no reply";
          self.scrollToEnd();
        });
      },
      run: function (q) {
        this.send(q.cmd);
      },
    },
    template:
      '<div class="page admin-page">' +
      '  <button class="icon-btn only-mobile" @click="back" aria-label="Back">' +
      '    <mw-icon name="arrow-left" :size="20" />' +
      '  </button>' +
      '  <div class="detail-hero">' +
      '    <mw-avatar :contact="contact" size="lg" />' +
      '    <div class="detail-hero__name">{{ contact.adv_name }}</div>' +
      '    <mw-badge :type="contact.type" />' +
      '    <div class="detail-hero__key mono">{{ contact.public_key }}</div>' +
      '  </div>' +

      /* ---------- login gate ---------- */
      '  <div v-if="!authed" class="auth-card">' +
      '    <div class="auth-card__icon"><mw-icon name="lock" :size="30" /></div>' +
      '    <div>' +
      '      <div class="detail-hero__name">Admin login</div>' +
      '      <p class="path-hint">{{ title }} only answers CLI commands after a login. Enter its admin password.</p>' +
      '    </div>' +
      '    <form @submit.prevent="login">' +
      '      <div class="field">' +
      '        <input class="input" type="password" v-model="password" placeholder="Admin password" autocomplete="off" />' +
      '      </div>' +
      '      <button class="btn btn--primary btn--block" type="submit" :disabled="!password || loginBusy">' +
      '        {{ loginBusy ? "Logging in…" : "Log in" }}' +
      '      </button>' +
      '    </form>' +
      '    <p v-if="loginError" class="path-hint path-hint--err">{{ loginError }}</p>' +
      '  </div>' +

      /* ---------- pane ---------- */
      '  <div v-else class="settings-layout">' +
      '    <nav class="settings-tabs" role="tablist" aria-label="Admin sections">' +
      '      <button v-for="t in tabs" :key="t.id" type="button" class="settings-tab"' +
      '              :class="{ \'is-active\': tab === t.id }" role="tab" :aria-selected="tab === t.id"' +
      '              @click="openTab(t.id)">' +
      '        <mw-icon :name="t.icon" :size="18" />' +
      '        <span>{{ t.label }}</span>' +
      '      </button>' +
      '    </nav>' +

      '    <div class="settings-panel">' +
      '      <div class="admin-bar">' +
      '        <span class="admin-chip"><mw-icon name="lock" :size="13" /> {{ adminRole }}</span>' +
      '        <button class="btn btn--ghost btn--sm" type="button" @click="readTab(tab, true)" :disabled="loading[tab]">' +
      '          <mw-icon name="refresh-cw" :size="14" :class="{ pinging: loading[tab] }" /> Refresh' +
      '        </button>' +
      '        <button class="btn btn--ghost btn--sm" type="button" @click="logout">' +
      '          <mw-icon name="log-out" :size="14" /> Log out' +
      '        </button>' +
      '        <button class="btn btn--ghost btn--sm" type="button" @click="$router.push(\'/contacts/\' + contact.public_key + \'/info\')">' +
      '          <mw-icon name="info" :size="14" /> Info' +
      '        </button>' +
      '      </div>' +
      '      <p v-if="readProgress" class="path-hint">{{ readProgress }}</p>' +
      '      <p v-if="tabError" class="path-hint path-hint--err">{{ tabError }}</p>' +

      /* ---------- status ---------- */
      '      <template v-if="tab === \'status\'">' +
      '        <div class="card">' +
      '          <div class="card__head">' +
      '            <div class="card__title">Node</div>' +
      '            <button class="btn btn--ghost btn--sm" type="button" @click="runAction(\'advert\', \'Advert\')">Send advert</button>' +
      '          </div>' +
      '          <div v-for="row in statusLines" :key="row.key" class="admin-status">' +
      '            <span class="admin-status__k">{{ row.key }}</span>' +
      '            <pre class="admin-status__v">{{ row.text }}</pre>' +
      '          </div>' +
      '          <p v-if="!statusLines.length && !loading.status" class="path-hint">Nothing read yet.</p>' +
      '          <p v-if="errors.status" class="path-hint path-hint--err">{{ errors.status }}</p>' +
      '        </div>' +

      '        <div class="card">' +
      '          <div class="card__head">' +
      '            <div class="card__title">Neighbours</div>' +
      '            <span class="path-hint">{{ neighborRows.length }} heard</span>' +
      '          </div>' +
      '          <p v-if="!neighborRows.length && !loading.status" class="path-hint">No neighbours reported.</p>' +
      '          <div v-for="n in neighborRows" :key="n.hash" class="neighbor-row">' +
      '            <span class="neighbor-row__hash mono">{{ n.hash }}</span>' +
      '            <span class="neighbor-row__name">{{ n.name || "Unknown node" }}</span>' +
      '            <span class="neighbor-row__dist">{{ n.dist }} m</span>' +
      '            <span class="neighbor-row__snr">{{ n.snr }} dB</span>' +
      '          </div>' +
      '        </div>' +

      '        <div class="card">' +
      '          <div class="card__title">Actions</div>' +
      '          <div class="action-row">' +
      '            <button class="action-btn" type="button" @click="runAction(\'advert\', \'Advert\')">' +
      '              <mw-icon name="satellite-dish" :size="18" /><span>Advert</span>' +
      '            </button>' +
      '            <button class="action-btn" type="button" @click="runAction(\'advert.zerohop\', \'Zero-hop advert\')">' +
      '              <mw-icon name="satellite-dish" :size="18" /><span>Zero-hop advert</span>' +
      '            </button>' +
      '            <button class="action-btn" type="button" @click="runAction(\'clock sync\', \'Clock sync\')">' +
      '              <mw-icon name="clock" :size="18" /><span>Clock sync</span>' +
      '            </button>' +
      '            <button class="action-btn" type="button" @click="runAction(\'clear stats\', \'Stats cleared\')">' +
      '              <mw-icon name="refresh-cw" :size="18" /><span>Clear stats</span>' +
      '            </button>' +
      '            <button class="action-btn action-btn--danger" type="button" @click="runAction(\'reboot\', \'Rebooting\')">' +
      '              <mw-icon name="refresh-cw" :size="18" /><span>Reboot</span>' +
      '            </button>' +
      '          </div>' +
      '          <p v-if="notes.action" class="path-hint">{{ notes.action }}</p>' +
      '          <p v-if="errors.action" class="path-hint path-hint--err">{{ errors.action }}</p>' +
      '        </div>' +
      '      </template>' +

      /* ---------- field tabs ---------- */
      '      <template v-if="fields.length">' +
      '        <div class="card">' +
      '          <div class="card__title">{{ tab === \'node\' ? "Name and location" : tab === \'radio\' ? "Radio" : tab === \'advert\' ? "Advertising" : tab === \'access\' ? "Access" : "Advanced" }}</div>' +
      '          <div v-for="f in visibleFields" :key="f.key" class="admin-field">' +
      '            <template v-if="f.type === \'radio\'">' +
      '              <div class="form-grid form-grid--2">' +
      '                <label class="field">' +
      '                  <span class="field__label">Frequency (MHz)</span>' +
      '                  <input class="input" type="number" step="0.001" v-model="vars.radio.freq" />' +
      '                </label>' +
      '                <label class="field">' +
      '                  <span class="field__label">Bandwidth (kHz)</span>' +
      '                  <input class="input" type="number" step="1" v-model="vars.radio.bw" />' +
      '                </label>' +
      '                <label class="field">' +
      '                  <span class="field__label">Spreading factor</span>' +
      '                  <input class="input" type="number" step="1" min="5" max="12" v-model="vars.radio.sf" />' +
      '                </label>' +
      '                <label class="field">' +
      '                  <span class="field__label">Coding rate</span>' +
      '                  <input class="input" type="number" step="1" min="5" max="8" v-model="vars.radio.cr" />' +
      '                </label>' +
      '              </div>' +
      '              <p class="field__hint">Every node on the mesh must use the same parameters. The node reboots after a radio change.</p>' +
      '            </template>' +
      '            <template v-else-if="f.type === \'toggle\'">' +
      '              <label class="admin-toggle">' +
      '                <input type="checkbox" v-model="vars[f.key]" />' +
      '                <span class="field__label">{{ f.label }}</span>' +
      '              </label>' +
      '            </template>' +
      '            <template v-else-if="f.type === \'select\'">' +
      '              <label class="field">' +
      '                <span class="field__label">{{ f.label }}</span>' +
      '                <select class="input" v-model="vars[f.key]">' +
      '                  <option v-for="o in f.options" :key="o" :value="o">{{ o }}</option>' +
      '                </select>' +
      '              </label>' +
      '            </template>' +
      '            <template v-else-if="f.type === \'textarea\'">' +
      '              <label class="field">' +
      '                <span class="field__label">{{ f.label }}</span>' +
      '                <textarea class="input" rows="3" v-model="vars[f.key]"></textarea>' +
      '              </label>' +
      '            </template>' +
      '            <template v-else>' +
      '              <label class="field">' +
      '                <span class="field__label">{{ f.label }}</span>' +
      '                <input class="input" :type="f.type" :step="f.step" :min="f.min" :max="f.max" v-model="vars[f.key]" />' +
      '              </label>' +
      '            </template>' +
      '            <p v-if="f.hint" class="field__hint">{{ f.hint }}</p>' +
      '            <div class="admin-field__row">' +
      '              <button v-if="dirty(f.key)" class="btn btn--primary btn--sm" type="button" @click="save(f.key)" :disabled="saving[f.key]">' +
      '                {{ saving[f.key] ? "Saving…" : "Save" }}' +
      '              </button>' +
      '              <span v-if="notes[f.key]" class="path-hint">{{ notes[f.key] }}</span>' +
      '              <span v-if="errors[f.key]" class="path-hint path-hint--err">{{ errors[f.key] }}</span>' +
      '            </div>' +
      '          </div>' +

      '          <p v-if="unsupportedNote" class="path-hint">This node does not support: {{ unsupportedNote }}</p>' +
      /* admin password change lives on the access tab */
      '          <div v-if="tab === \'access\'" class="admin-field">' +
      '            <label class="field">' +
      '              <span class="field__label">Admin password</span>' +
      '              <input class="input" type="password" v-model="password" placeholder="New admin password" autocomplete="off" />' +
      '            </label>' +
      '            <p class="field__hint">Sent as the <code>password</code> command. It replaces the password this login used.</p>' +
      '            <div class="admin-field__row">' +
      '              <button class="btn btn--primary btn--sm" type="button" @click="setPassword" :disabled="!password || saving.password">' +
      '                {{ saving.password ? "Saving…" : "Change password" }}' +
      '              </button>' +
      '              <span v-if="notes.password" class="path-hint">{{ notes.password }}</span>' +
      '              <span v-if="errors.password" class="path-hint path-hint--err">{{ errors.password }}</span>' +
      '            </div>' +
      '          </div>' +
      '        </div>' +
      '      </template>' +

      /* ---------- acl ---------- */
      '      <template v-if="tab === \'acl\'">' +
      '        <div class="card">' +
      '          <div class="card__head">' +
      '            <div class="card__title">Access control list</div>' +
      '            <span class="path-hint">Roles: 1 read only, 2 read/write, 3 admin</span>' +
      '          </div>' +
      '          <p v-if="!acl.length && !loading.acl" class="path-hint">No clients on the list.</p>' +
      '          <div v-for="(c, i) in acl" :key="c.pubkey + \'-\' + i" class="acl-row">' +
      '            <span class="acl-row__key mono">{{ c.pubkey }}</span>' +
      '            <select class="input acl-row__role" v-model.number="c.perms">' +
      '              <option v-for="r in roles" :key="r.value" :value="r.value">{{ r.label }}</option>' +
      '            </select>' +
      '            <button class="icon-btn" type="button" @click="aclRemove(i)" aria-label="Remove">' +
      '              <mw-icon name="trash-2" :size="16" />' +
      '            </button>' +
      '          </div>' +
      '          <div class="acl-add">' +
      '            <input class="input mono" v-model="aclAddKey" placeholder="64 hex public key" autocomplete="off" spellcheck="false" />' +
      '            <select class="input acl-add__role" v-model.number="aclAddRole">' +
      '              <option v-for="r in roles" :key="r.value" :value="r.value">{{ r.label }}</option>' +
      '            </select>' +
      '            <button class="btn btn--ghost btn--sm" type="button" @click="aclAdd">Add</button>' +
      '          </div>' +
      '          <div class="admin-field__row">' +
      '            <button class="btn btn--primary btn--sm" type="button" @click="saveAcl" :disabled="aclSaving || !aclDirty()">' +
      '              {{ aclSaving ? "Saving…" : "Save access list" }}' +
      '            </button>' +
      '            <span v-if="notes.acl" class="path-hint">{{ notes.acl }}</span>' +
      '            <span v-if="errors.acl" class="path-hint path-hint--err">{{ errors.acl }}</span>' +
      '          </div>' +
      '        </div>' +
      '      </template>' +

      /* ---------- regions ---------- */
      '      <template v-if="tab === \'regions\'">' +
      '        <div class="card">' +
      '          <div class="card__head">' +
      '            <div class="card__title">Regions</div>' +
      '            <span class="path-hint">Home: {{ regionHome || "none" }} · Default: {{ regionDefault || "none" }}</span>' +
      '          </div>' +
      '          <p v-if="!regions.length && !loading.regions" class="path-hint">No regions on this node.</p>' +
      '          <div v-for="r in regions" :key="r.name" class="region-row" :style="{ paddingLeft: (r.depth * 14) + \'px\' }">' +
      '            <span class="region-row__name mono">{{ r.name }}</span>' +
      '            <span v-if="r.home" class="region-row__tag">home</span>' +
      '            <span v-if="r.flood" class="region-row__tag region-row__tag--flood">flood</span>' +
      '            <span class="region-row__actions">' +
      '              <button v-if="!r.home" class="btn btn--ghost btn--sm" type="button" @click="regionRun(\'region home \' + r.name, \'Home set\')">Home</button>' +
      '              <button class="btn btn--ghost btn--sm" type="button" @click="regionRun(\'region \' + (r.flood ? \'denyf\' : \'allowf\') + \' \' + r.name, \'Flood updated\')">{{ r.flood ? "Deny flood" : "Allow flood" }}</button>' +
      '              <button class="btn btn--ghost btn--sm" type="button" @click="regionRun(\'region remove \' + r.name, \'Removed\')">Remove</button>' +
      '            </span>' +
      '          </div>' +
      '          <div class="acl-add">' +
      '            <input class="input" v-model="regionAddName" placeholder="New region name" autocomplete="off" />' +
      '            <input class="input" v-model="regionAddParent" placeholder="Parent (* for root)" autocomplete="off" />' +
      '            <button class="btn btn--ghost btn--sm" type="button" @click="regionAdd">Add</button>' +
      '          </div>' +
      '          <div class="admin-field__row">' +
      '            <button class="btn btn--primary btn--sm" type="button" @click="regionRun(\'region save\', \'Regions saved\')" :disabled="regionBusy">' +
      '              Save to flash' +
      '            </button>' +
      '            <span v-if="notes.regions" class="path-hint">{{ notes.regions }}</span>' +
      '            <span v-if="errors.regions" class="path-hint path-hint--err">{{ errors.regions }}</span>' +
      '          </div>' +
      '        </div>' +
      '      </template>' +

      /* ---------- console ---------- */
      '      <template v-if="tab === \'console\'">' +
      '        <div class="card">' +
      '          <div class="card__head">' +
      '            <div class="card__title">{{ title }} console</div>' +
      '            <span class="path-hint">CLI over the mesh</span>' +
      '          </div>' +
      '          <div class="cli-log" ref="log">' +
      '            <p v-if="!log.length" class="cli-log__empty">No commands yet. Pick one below or type a command.</p>' +
      '            <div v-for="row in log" :key="row.key" class="cli-line" :class="\'cli-line--\' + row.kind">' +
      '              <span class="cli-line__prompt">{{ row.kind === "cmd" ? ">" : "" }}</span>' +
      '              <span class="cli-line__text">{{ row.text }}</span>' +
      '            </div>' +
      '          </div>' +
      '          <form class="cli-form" @submit.prevent="send()">' +
      '            <input class="input" v-model="command" placeholder="status" autocomplete="off" spellcheck="false" />' +
      '            <button class="btn btn--primary" type="submit" :disabled="!canSend">' +
      '              <mw-icon name="send" :size="16" />' +
      '            </button>' +
      '          </form>' +
      '          <p v-if="consoleError" class="path-hint path-hint--err">{{ consoleError }}</p>' +
      '        </div>' +
      '        <div class="card">' +
      '          <div class="card__title">Quick commands</div>' +
      '          <div class="action-row">' +
      '            <button v-for="q in quick" :key="q.cmd" class="action-btn" type="button" :disabled="consoleBusy" @click="run(q)">' +
      '              <span>{{ q.label }}</span>' +
      '            </button>' +
      '          </div>' +
      '        </div>' +
      '      </template>' +
      '    </div>' +
      '  </div>' +
      '</div>',
  };
})();
