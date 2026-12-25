/* Settings — node configuration in tabs: Radio, Node, Device, Dashboard.

   Everything on the first three tabs is read from and written to the node
   through the daemon (GET /device/self|info|battery|stats, PUT /device/*).
   The Dashboard tab holds the two client-side settings that actually matter:
   the theme and the bridge access token. */

(function () {
  window.MW = window.MW || {};
  MW.views = MW.views || {};

  var BW_OPTIONS = [62.5, 125, 250, 500];
  var SF_OPTIONS = [5, 6, 7, 8, 9, 10, 11, 12];
  var CR_OPTIONS = [
    { value: 5, label: "4/5" },
    { value: 6, label: "4/6" },
    { value: 7, label: "4/7" },
    { value: 8, label: "4/8" },
  ];

  function numOrNull(v) {
    if (v === "" || v == null) return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function withCurrent(options, current) {
    var list = options.slice();
    if (current != null && list.indexOf(current) === -1) {
      list.push(current);
      list.sort(function (a, b) { return a - b; });
    }
    return list;
  }

  MW.views.SettingsView = {
    name: "MwSettingsView",
    data: function () {
      return {
        store: MW.store,
        tab: "radio",
        tabs: [
          { id: "radio", label: "Radio", icon: "radio-tower" },
          { id: "node", label: "Node", icon: "sliders-horizontal" },
          { id: "device", label: "Device", icon: "server" },
          { id: "dashboard", label: "Dashboard", icon: "settings" },
        ],

        // Radio form
        radio: { freq: "", bw: "", sf: "", cr: "", tx: "" },
        radioBusy: false,
        radioMsg: "",
        radioErr: "",

        // Node forms
        name: "",
        nameBusy: false,
        nameMsg: "",
        nameErr: "",
        lat: "",
        lon: "",
        coordsBusy: false,
        coordsMsg: "",
        coordsErr: "",
        timeBusy: false,
        timeMsg: "",
        timeErr: "",
        advertBusy: "",
        advertMsg: "",
        advertErr: "",
        rebootOpen: false,
        rebootBusy: false,
        rebootMsg: "",
        rebootErr: "",

        // Device tab
        syncBusy: false,
        syncMsg: "",
        syncErr: "",

        // Dashboard tab
        token: "",
        tokenBusy: false,
        tokenMsg: "",
        tokenErr: "",
      };
    },
    computed: {
      self: function () {
        return this.store.deviceSelf || {};
      },
      info: function () {
        return this.store.deviceInfo || {};
      },
      battery: function () {
        return this.store.deviceBattery || {};
      },
      stats: function () {
        return this.store.deviceStats || {};
      },
      maxTx: function () {
        var m = numOrNull(this.self.max_tx_power);
        return m == null ? 22 : m;
      },
      bwOptions: function () {
        return withCurrent(BW_OPTIONS, numOrNull(this.self.radio_bw));
      },
      sfOptions: function () {
        return withCurrent(SF_OPTIONS, numOrNull(this.self.radio_sf));
      },
      crOptions: function () {
        var current = numOrNull(this.self.radio_cr);
        var list = CR_OPTIONS.slice();
        if (current != null && !list.some(function (c) { return c.value === current; })) {
          list.push({ value: current, label: "4/" + current });
        }
        return list;
      },
      radioDirty: function () {
        var s = this.self;
        if (!s || !this.store.deviceLoaded) return false;
        return numOrNull(this.radio.freq) !== numOrNull(s.radio_freq) ||
          numOrNull(this.radio.bw) !== numOrNull(s.radio_bw) ||
          numOrNull(this.radio.sf) !== numOrNull(s.radio_sf) ||
          numOrNull(this.radio.cr) !== numOrNull(s.radio_cr) ||
          numOrNull(this.radio.tx) !== numOrNull(s.tx_power);
      },
      nameDirty: function () {
        if (!this.store.deviceLoaded) return false;
        return this.name.trim() !== String(this.self.name || "");
      },
      coordsDirty: function () {
        if (!this.store.deviceLoaded) return false;
        return numOrNull(this.lat) !== numOrNull(this.self.adv_lat) ||
          numOrNull(this.lon) !== numOrNull(this.self.adv_lon);
      },
      firmware: function () {
        var ver = this.info.ver || "";
        var build = this.info.fw_build || "";
        if (!ver && !build) return "—";
        return build ? ver + " (" + build + ")" : ver;
      },
      batteryText: function () {
        var mv = numOrNull(this.battery.level);
        if (mv == null && this.stats.core) mv = numOrNull(this.stats.core.battery_mv);
        if (mv == null) return "—";
        return (mv / 1000).toFixed(2) + " V";
      },
      uptimeText: function () {
        var s = this.stats.core ? numOrNull(this.stats.core.uptime_secs) : null;
        if (s == null) return "—";
        var d = Math.floor(s / 86400);
        var h = Math.floor((s % 86400) / 3600);
        var m = Math.floor((s % 3600) / 60);
        if (d) return d + "d " + h + "h";
        if (h) return h + "h " + m + "m";
        return m + "m";
      },
      storageText: function () {
        var used = numOrNull(this.battery.used_kb);
        var total = numOrNull(this.battery.total_kb);
        if (used == null || total == null) return "—";
        return used + " KB of " + total + " KB";
      },
    },
    watch: {
      // Refill the forms whenever the node's live settings are (re)loaded.
      self: {
        immediate: true,
        handler: function (s) {
          if (!s) return;
          this.radio.freq = s.radio_freq != null ? String(s.radio_freq) : "";
          this.radio.bw = s.radio_bw != null ? String(s.radio_bw) : "";
          this.radio.sf = s.radio_sf != null ? String(s.radio_sf) : "";
          this.radio.cr = s.radio_cr != null ? String(s.radio_cr) : "";
          this.radio.tx = s.tx_power != null ? String(s.tx_power) : "";
          this.name = s.name != null ? String(s.name) : "";
          this.lat = s.adv_lat != null ? String(s.adv_lat) : "";
          this.lon = s.adv_lon != null ? String(s.adv_lon) : "";
        },
      },
    },
    mounted: function () {
      this.store.loadDevice();
      var api = window.MW && window.MW.api;
      if (api && typeof api.getToken === "function") this.token = api.getToken() || "";
    },
    methods: {
      reload: function () {
        this.store.loadDevice();
      },
      flash: function (key, text) {
        var self = this;
        this[key] = text;
        setTimeout(function () { if (self[key] === text) self[key] = ""; }, 3000);
      },

      /* ---------- radio ---------- */

      resetRadio: function () {
        var s = this.self;
        this.radioErr = "";
        this.radio.freq = s.radio_freq != null ? String(s.radio_freq) : "";
        this.radio.bw = s.radio_bw != null ? String(s.radio_bw) : "";
        this.radio.sf = s.radio_sf != null ? String(s.radio_sf) : "";
        this.radio.cr = s.radio_cr != null ? String(s.radio_cr) : "";
        this.radio.tx = s.tx_power != null ? String(s.tx_power) : "";
      },
      saveRadio: function () {
        var self = this;
        if (this.radioBusy) return;
        var freq = numOrNull(this.radio.freq);
        var bw = numOrNull(this.radio.bw);
        var sf = numOrNull(this.radio.sf);
        var cr = numOrNull(this.radio.cr);
        var tx = numOrNull(this.radio.tx);
        var err = "";
        if (freq === null || freq <= 0) err = "Enter a frequency in MHz.";
        else if (bw === null || bw <= 0) err = "Choose a bandwidth.";
        else if (sf === null || sf < 5 || sf > 12) err = "Spreading factor must be 5 to 12.";
        else if (cr === null || cr < 5 || cr > 8) err = "Coding rate must be 4/5 to 4/8.";
        else if (tx === null || tx < 0 || tx > this.maxTx) err = "TX power must be 0 to " + this.maxTx + " dBm.";
        this.radioMsg = "";
        if (err) {
          this.radioErr = err;
          return;
        }
        this.radioErr = "";
        this.radioBusy = true;
        Promise.resolve(this.store.saveRadioSettings(
          { freq: freq, bw: bw, sf: sf, cr: cr }, tx
        )).then(
          function (r) {
            self.radioBusy = false;
            if (r && r.ok) self.flash("radioMsg", "Radio settings saved.");
            else self.radioErr = (r && r.error) || "The radio settings were not saved.";
          },
          function (e) {
            self.radioBusy = false;
            self.radioErr = (e && e.message) || "The radio settings were not saved.";
          }
        );
      },

      /* ---------- node ---------- */

      saveName: function () {
        var self = this;
        if (this.nameBusy) return;
        var v = this.name.trim();
        this.nameMsg = "";
        if (!v) {
          this.nameErr = "Enter a node name.";
          return;
        }
        if (v.length > 32) {
          this.nameErr = "Name must be 32 characters or fewer.";
          return;
        }
        this.nameErr = "";
        this.nameBusy = true;
        Promise.resolve(this.store.setName(v)).then(
          function (r) {
            self.nameBusy = false;
            if (r && r.ok) self.flash("nameMsg", "Name saved.");
            else self.nameErr = (r && r.error) || "The name was not saved.";
          },
          function (e) {
            self.nameBusy = false;
            self.nameErr = (e && e.message) || "The name was not saved.";
          }
        );
      },
      saveCoords: function () {
        var self = this;
        if (this.coordsBusy) return;
        var lat = numOrNull(this.lat);
        var lon = numOrNull(this.lon);
        this.coordsMsg = "";
        if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
          this.coordsErr = "Enter a latitude (-90 to 90) and longitude (-180 to 180).";
          return;
        }
        this.coordsErr = "";
        this.coordsBusy = true;
        Promise.resolve(this.store.setCoords(lat, lon)).then(
          function (r) {
            self.coordsBusy = false;
            if (r && r.ok) self.flash("coordsMsg", "Position saved.");
            else self.coordsErr = (r && r.error) || "The position was not saved.";
          },
          function (e) {
            self.coordsBusy = false;
            self.coordsErr = (e && e.message) || "The position was not saved.";
          }
        );
      },
      syncTime: function () {
        var self = this;
        if (this.timeBusy) return;
        this.timeBusy = true;
        this.timeErr = "";
        this.timeMsg = "";
        Promise.resolve(this.store.syncTime()).then(
          function (r) {
            self.timeBusy = false;
            if (r && r.ok) self.flash("timeMsg", "Node clock set from the daemon.");
            else self.timeErr = (r && r.error) || "The clock was not updated.";
          },
          function (e) {
            self.timeBusy = false;
            self.timeErr = (e && e.message) || "The clock was not updated.";
          }
        );
      },
      advertise: function (mode) {
        var self = this;
        if (this.advertBusy) return;
        this.advertBusy = mode;
        this.advertErr = "";
        this.advertMsg = "";
        Promise.resolve(this.store.advertise(mode)).then(
          function (r) {
            self.advertBusy = "";
            if (r && r.ok) {
              self.flash("advertMsg", mode === "flood" ? "Flood advert sent." : "Zero-hop advert sent.");
            } else {
              self.advertErr = (r && r.error) || "The advert was not sent.";
            }
          },
          function (e) {
            self.advertBusy = "";
            self.advertErr = (e && e.message) || "The advert was not sent.";
          }
        );
      },
      confirmReboot: function () {
        var self = this;
        if (this.rebootBusy) return;
        this.rebootBusy = true;
        this.rebootErr = "";
        Promise.resolve(this.store.reboot()).then(
          function (r) {
            self.rebootBusy = false;
            if (r && r.ok) {
              self.rebootOpen = false;
              self.flash("rebootMsg", "Reboot command sent. The node will be back shortly.");
            } else {
              self.rebootErr = (r && r.error) || "The reboot command was not accepted.";
            }
          },
          function (e) {
            self.rebootBusy = false;
            self.rebootErr = (e && e.message) || "The reboot command was not accepted.";
          }
        );
      },

      /* ---------- device ---------- */

      syncContacts: function () {
        var self = this;
        if (this.syncBusy) return;
        this.syncBusy = true;
        this.syncErr = "";
        this.syncMsg = "";
        Promise.resolve(this.store.syncContacts()).then(
          function (r) {
            self.syncBusy = false;
            if (r && r.ok) self.flash("syncMsg", "Contact list synced from the node.");
            else self.syncErr = (r && r.error) || "The sync request failed.";
          },
          function (e) {
            self.syncBusy = false;
            self.syncErr = (e && e.message) || "The sync request failed.";
          }
        );
      },

      /* ---------- dashboard ---------- */

      saveToken: function () {
        var self = this;
        var api = window.MW && window.MW.api;
        if (!api || typeof api.setToken !== "function") {
          this.tokenErr = "The API client is not loaded.";
          return;
        }
        this.tokenErr = "";
        this.tokenMsg = "";
        api.setToken(this.token.trim());
        this.tokenBusy = true;
        Promise.resolve(this.store.refresh()).then(
          function () {
            self.tokenBusy = false;
            self.flash("tokenMsg", "Token saved.");
          },
          function (err) {
            self.tokenBusy = false;
            self.tokenErr = (err && err.message) || "The token could not be applied.";
          }
        );
      },
    },
    template:
      '<div class="page settings-page">' +
      '  <h1 class="page__title">Settings</h1>' +
      '  <div class="settings-layout">' +
      '    <nav class="settings-tabs" role="tablist" aria-label="Settings sections">' +
      '      <button v-for="t in tabs" :key="t.id" type="button" class="settings-tab"' +
      '              :class="{ \'is-active\': tab === t.id }" role="tab" :aria-selected="tab === t.id"' +
      '              @click="tab = t.id">' +
      '        <mw-icon :name="t.icon" :size="18" />' +
      '        <span>{{ t.label }}</span>' +
      '      </button>' +
      '    </nav>' +

      '    <div class="settings-panel">' +
      '      <div v-if="store.deviceError" class="card">' +
      '        <div class="card__title">Node unavailable</div>' +
      '        <p class="path-hint path-hint--err" style="margin-bottom:var(--sp-3)">{{ store.deviceError }}</p>' +
      '        <button class="btn btn--ghost btn--sm" type="button" @click="reload" :disabled="store.deviceLoading">' +
      '          <mw-icon name="refresh-cw" :size="14" :class="{ pinging: store.deviceLoading }" /> Retry' +
      '        </button>' +
      '      </div>' +

      /* ---------- Radio ---------- */
      '      <template v-if="tab === \'radio\'">' +
      '        <div class="card">' +
      '          <div class="card__title">Radio</div>' +
      '          <p class="path-hint" style="margin-bottom:var(--sp-4)">' +
      '            Every node on the mesh must use the same parameters. Changing them moves this node off the current network.' +
      '          </p>' +
      '          <mw-empty v-if="!store.deviceLoaded" icon="refresh-cw" title="Loading" subtitle="Reading the radio settings from the node." />' +
      '          <form v-else novalidate @submit.prevent="saveRadio">' +
      '            <div class="form-grid form-grid--2">' +
      '              <label class="field">' +
      '                <span class="field__label">Frequency (MHz)</span>' +
      '                <input class="input" type="number" step="0.001" min="0" v-model="radio.freq" :disabled="radioBusy" />' +
      '              </label>' +
      '              <label class="field">' +
      '                <span class="field__label">Bandwidth (kHz)</span>' +
      '                <select class="input" v-model="radio.bw" :disabled="radioBusy">' +
      '                  <option v-for="b in bwOptions" :key="b" :value="String(b)">{{ b }}</option>' +
      '                </select>' +
      '              </label>' +
      '              <label class="field">' +
      '                <span class="field__label">Spreading factor</span>' +
      '                <select class="input" v-model="radio.sf" :disabled="radioBusy">' +
      '                  <option v-for="s in sfOptions" :key="s" :value="String(s)">SF{{ s }}</option>' +
      '                </select>' +
      '              </label>' +
      '              <label class="field">' +
      '                <span class="field__label">Coding rate</span>' +
      '                <select class="input" v-model="radio.cr" :disabled="radioBusy">' +
      '                  <option v-for="c in crOptions" :key="c.value" :value="String(c.value)">{{ c.label }}</option>' +
      '                </select>' +
      '              </label>' +
      '              <label class="field">' +
      '                <span class="field__label">TX power (dBm)</span>' +
      '                <input class="input" type="number" step="1" min="0" :max="maxTx" v-model="radio.tx" :disabled="radioBusy" />' +
      '                <span class="field__hint">0 to {{ maxTx }} dBm</span>' +
      '              </label>' +
      '            </div>' +
      '            <p v-if="radioErr" class="path-hint path-hint--err">{{ radioErr }}</p>' +
      '            <p v-else-if="radioMsg" class="path-hint">{{ radioMsg }}</p>' +
      '            <div class="settings-actions">' +
      '              <button class="btn btn--primary" type="submit" :disabled="radioBusy || !radioDirty">' +
      '                <mw-icon name="check" :size="16" :class="{ pinging: radioBusy }" />' +
      '                {{ radioBusy ? "Saving…" : "Save radio settings" }}' +
      '              </button>' +
      '              <button class="btn btn--ghost" type="button" @click="resetRadio" :disabled="radioBusy || !radioDirty">Reset</button>' +
      '            </div>' +
      '          </form>' +
      '        </div>' +
      '      </template>' +

      /* ---------- Node ---------- */
      '      <template v-if="tab === \'node\'">' +
      '        <div class="card">' +
      '          <div class="card__title">Name</div>' +
      '          <form novalidate @submit.prevent="saveName">' +
      '            <label class="field">' +
      '              <span class="field__label">Advertised name</span>' +
      '              <input class="input" type="text" maxlength="32" v-model="name" :disabled="nameBusy" placeholder="Node name" />' +
      '              <span class="field__hint">Shown to other nodes in adverts and messages.</span>' +
      '            </label>' +
      '            <p v-if="nameErr" class="path-hint path-hint--err">{{ nameErr }}</p>' +
      '            <p v-else-if="nameMsg" class="path-hint">{{ nameMsg }}</p>' +
      '            <div class="settings-actions">' +
      '              <button class="btn btn--primary" type="submit" :disabled="nameBusy || !nameDirty">' +
      '                {{ nameBusy ? "Saving…" : "Save name" }}' +
      '              </button>' +
      '            </div>' +
      '          </form>' +
      '        </div>' +

      '        <div class="card">' +
      '          <div class="card__title">Position</div>' +
      '          <form novalidate @submit.prevent="saveCoords">' +
      '            <div class="form-grid form-grid--2">' +
      '              <label class="field">' +
      '                <span class="field__label">Latitude</span>' +
      '                <input class="input" type="number" step="0.000001" min="-90" max="90" v-model="lat" :disabled="coordsBusy" />' +
      '              </label>' +
      '              <label class="field">' +
      '                <span class="field__label">Longitude</span>' +
      '                <input class="input" type="number" step="0.000001" min="-180" max="180" v-model="lon" :disabled="coordsBusy" />' +
      '              </label>' +
      '            </div>' +
      '            <p class="field__hint" style="margin-bottom:var(--sp-2)">Advertised location, used by the map.</p>' +
      '            <p v-if="coordsErr" class="path-hint path-hint--err">{{ coordsErr }}</p>' +
      '            <p v-else-if="coordsMsg" class="path-hint">{{ coordsMsg }}</p>' +
      '            <div class="settings-actions">' +
      '              <button class="btn btn--primary" type="submit" :disabled="coordsBusy || !coordsDirty">' +
      '                {{ coordsBusy ? "Saving…" : "Save position" }}' +
      '              </button>' +
      '            </div>' +
      '          </form>' +
      '        </div>' +

      '        <div class="card">' +
      '          <div class="card__title">Clock</div>' +
      '          <p class="path-hint" style="margin-bottom:var(--sp-3)">Set the node clock from the daemon time.</p>' +
      '          <p v-if="timeErr" class="path-hint path-hint--err">{{ timeErr }}</p>' +
      '          <p v-else-if="timeMsg" class="path-hint">{{ timeMsg }}</p>' +
      '          <div class="settings-actions">' +
      '            <button class="btn btn--ghost" type="button" @click="syncTime" :disabled="timeBusy">' +
      '              <mw-icon name="clock" :size="16" :class="{ pinging: timeBusy }" />' +
      '              {{ timeBusy ? "Syncing…" : "Sync clock" }}' +
      '            </button>' +
      '          </div>' +
      '        </div>' +

      '        <div class="card">' +
      '          <div class="card__title">Advertise</div>' +
      '          <p class="path-hint" style="margin-bottom:var(--sp-3)">Announce this node to the mesh so others can hear it.</p>' +
      '          <p v-if="advertErr" class="path-hint path-hint--err">{{ advertErr }}</p>' +
      '          <p v-else-if="advertMsg" class="path-hint">{{ advertMsg }}</p>' +
      '          <div class="settings-actions">' +
      '            <button class="btn btn--ghost" type="button" @click="advertise(\'zero\')" :disabled="!!advertBusy">' +
      '              <mw-icon name="radio" :size="16" :class="{ pinging: advertBusy === \'zero\' }" /> Zero-hop advert' +
      '            </button>' +
      '            <button class="btn btn--ghost" type="button" @click="advertise(\'flood\')" :disabled="!!advertBusy">' +
      '              <mw-icon name="radio" :size="16" :class="{ pinging: advertBusy === \'flood\' }" /> Flood advert' +
      '            </button>' +
      '          </div>' +
      '        </div>' +

      '        <div class="card">' +
      '          <div class="card__title">Reboot</div>' +
      '          <p class="path-hint" style="margin-bottom:var(--sp-3)">Restart the radio node. It drops off the mesh for a few seconds.</p>' +
      '          <p v-if="rebootMsg" class="path-hint">{{ rebootMsg }}</p>' +
      '          <div class="settings-actions">' +
      '            <button class="btn btn--danger" type="button" @click="rebootOpen = true; rebootErr = \'\'" :disabled="rebootBusy">' +
      '              <mw-icon name="refresh-cw" :size="16" /> Reboot node' +
      '            </button>' +
      '          </div>' +
      '        </div>' +
      '      </template>' +

      /* ---------- Device ---------- */
      '      <template v-if="tab === \'device\'">' +
      '        <div class="card">' +
      '          <div class="card__head">' +
      '            <div class="card__title">Device</div>' +
      '            <button class="btn btn--ghost btn--sm" type="button" @click="reload" :disabled="store.deviceLoading">' +
      '              <mw-icon name="refresh-cw" :size="14" :class="{ pinging: store.deviceLoading }" /> Refresh' +
      '            </button>' +
      '          </div>' +
      '          <mw-empty v-if="!store.deviceLoaded" icon="refresh-cw" title="Loading" subtitle="Reading the device details." />' +
      '          <template v-else>' +
      '            <div class="kv"><span class="kv__k">Model</span><span class="kv__v">{{ info.model || "—" }}</span></div>' +
      '            <div class="kv"><span class="kv__k">Firmware</span><span class="kv__v">{{ firmware }}</span></div>' +
      '            <div class="kv"><span class="kv__k">Public key</span><span class="kv__v mono kv__v--wrap">{{ self.public_key || "—" }}</span></div>' +
      '            <div class="kv"><span class="kv__k">Path hash width</span><span class="kv__v">{{ store.pathHashBytes }} byte{{ store.pathHashBytes === 1 ? "" : "s" }}</span></div>' +
      '            <div class="kv"><span class="kv__k">Contact slots</span><span class="kv__v">{{ info.max_contacts != null ? info.max_contacts : "—" }}</span></div>' +
      '            <div class="kv"><span class="kv__k">Channel slots</span><span class="kv__v">{{ info.max_channels != null ? info.max_channels : "—" }}</span></div>' +
      '            <div class="kv"><span class="kv__k">Battery</span><span class="kv__v">{{ batteryText }}</span></div>' +
      '            <div class="kv"><span class="kv__k">Uptime</span><span class="kv__v">{{ uptimeText }}</span></div>' +
      '            <div class="kv"><span class="kv__k">Flash used</span><span class="kv__v">{{ storageText }}</span></div>' +
      '          </template>' +
      '        </div>' +

      '        <div class="card">' +
      '          <div class="card__title">Contacts</div>' +
      '          <p class="path-hint" style="margin-bottom:var(--sp-3)">Pull the node contact list into the daemon archive.</p>' +
      '          <p v-if="syncErr" class="path-hint path-hint--err">{{ syncErr }}</p>' +
      '          <p v-else-if="syncMsg" class="path-hint">{{ syncMsg }}</p>' +
      '          <div class="settings-actions">' +
      '            <button class="btn btn--ghost" type="button" @click="syncContacts" :disabled="syncBusy">' +
      '              <mw-icon name="refresh-cw" :size="16" :class="{ pinging: syncBusy }" />' +
      '              {{ syncBusy ? "Syncing…" : "Sync contacts" }}' +
      '            </button>' +
      '          </div>' +
      '        </div>' +
      '      </template>' +

      /* ---------- Dashboard ---------- */
      '      <template v-if="tab === \'dashboard\'">' +
      '        <div class="card">' +
      '          <div class="card__title">Theme</div>' +
      '          <div class="theme-toggle">' +
      '            <button class="theme-toggle__opt" :class="{ \'is-active\': store.theme === \'dark\' }" @click="store.setTheme(\'dark\')">' +
      '              <mw-icon name="moon" :size="16" /> Dark' +
      '            </button>' +
      '            <button class="theme-toggle__opt" :class="{ \'is-active\': store.theme === \'light\' }" @click="store.setTheme(\'light\')">' +
      '              <mw-icon name="sun" :size="16" /> Light' +
      '            </button>' +
      '          </div>' +
      '        </div>' +
      '        <div class="card">' +
      '          <div class="card__title">Bridge access</div>' +
      '          <form novalidate @submit.prevent="saveToken">' +
      '            <label class="field">' +
      '              <span class="field__label">Access token</span>' +
      '              <input class="input" type="password" v-model="token" autocomplete="off" placeholder="Bridge token" />' +
      '              <span class="field__hint">Sent as a Bearer header on every request. Leave empty when the bridge has no token.</span>' +
      '            </label>' +
      '            <p v-if="tokenErr" class="path-hint path-hint--err">{{ tokenErr }}</p>' +
      '            <p v-else-if="tokenMsg" class="path-hint">{{ tokenMsg }}</p>' +
      '            <div class="settings-actions">' +
      '              <button class="btn btn--primary" type="submit" :disabled="tokenBusy">' +
      '                <mw-icon name="key-round" :size="16" :class="{ pinging: tokenBusy }" />' +
      '                {{ tokenBusy ? "Saving…" : "Save token" }}' +
      '              </button>' +
      '            </div>' +
      '          </form>' +
      '        </div>' +
      '      </template>' +
      '    </div>' +
      '  </div>' +

      '  <mw-modal v-if="rebootOpen" title="Reboot node" icon="refresh-cw" @close="rebootOpen = false">' +
      '    <p class="path-hint" style="margin-bottom:var(--sp-4)">The node will restart and drop off the mesh for a few seconds. Continue?</p>' +
      '    <p v-if="rebootErr" class="path-hint path-hint--err" style="margin-bottom:var(--sp-3)">{{ rebootErr }}</p>' +
      '    <div class="settings-actions">' +
      '      <button class="btn btn--danger" type="button" @click="confirmReboot" :disabled="rebootBusy">' +
      '        <mw-icon name="refresh-cw" :size="16" :class="{ pinging: rebootBusy }" />' +
      '        {{ rebootBusy ? "Rebooting…" : "Reboot" }}' +
      '      </button>' +
      '      <button class="btn btn--ghost" type="button" @click="rebootOpen = false" :disabled="rebootBusy">Cancel</button>' +
      '    </div>' +
      '  </mw-modal>' +
      "</div>",
  };
})();
