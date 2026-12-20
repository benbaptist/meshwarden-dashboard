/* Settings — appearance, node status, node identity, access token, about. */

(function () {
  window.MW = window.MW || {};
  MW.views = MW.views || {};

  MW.views.SettingsView = {
    name: "MwSettingsView",
    data: function () {
      return {
        store: MW.store,
        token: "",
        tokenBusy: false,
        tokenMsg: "",
        tokenErr: "",
      };
    },
    computed: {
      // store.account is null until the first load finishes.
      accountContact: function () {
        var a = this.store.account;
        if (!a) return null;
        return { public_key: a.public_key || "", adv_name: a.name || "Node", type: 1 };
      },
    },
    mounted: function () {
      var api = window.MW && window.MW.api;
      if (api && typeof api.getToken === "function") this.token = api.getToken() || "";
    },
    methods: {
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
            self.tokenMsg = "Token saved.";
            setTimeout(function () { self.tokenMsg = ""; }, 2500);
          },
          function (err) {
            self.tokenBusy = false;
            self.tokenErr = (err && err.message) || "The token could not be applied.";
          }
        );
      },
    },
    template:
      '<div class="page">' +
      '  <h1 class="page__title">Settings</h1>' +
      '  <div class="settings-grid">' +
      '    <div>' +
      '      <div class="card">' +
      '        <div class="card__title">Appearance</div>' +
      '        <div class="theme-toggle">' +
      '          <button class="theme-toggle__opt" :class="{ \'is-active\': store.theme === \'dark\' }" @click="store.setTheme(\'dark\')">' +
      '            <mw-icon name="moon" :size="16" /> Dark' +
      '          </button>' +
      '          <button class="theme-toggle__opt" :class="{ \'is-active\': store.theme === \'light\' }" @click="store.setTheme(\'light\')">' +
      '            <mw-icon name="sun" :size="16" /> Light' +
      '          </button>' +
      '        </div>' +
      '      </div>' +
      '      <div v-if="store.ready" class="card">' +
      '        <div class="card__title">Node</div>' +
      '        <div class="kv"><span class="kv__k">Daemon</span>' +
      '          <span class="kv__v" :style="{ color: store.connection.daemon ? \'var(--ok)\' : \'var(--danger)\' }">{{ store.connection.daemon ? "Reachable" : "Unreachable" }}</span></div>' +
      '        <div class="kv"><span class="kv__k">Radio</span>' +
      '          <span class="kv__v" :style="{ color: store.connection.device ? \'var(--ok)\' : \'var(--danger)\' }">{{ store.connection.device ? "Connected" : "Not connected" }}</span></div>' +
      '        <div class="kv"><span class="kv__k">Live updates</span>' +
      '          <span class="kv__v" :style="{ color: store.connection.ws ? \'var(--ok)\' : \'var(--text-2)\' }">{{ store.connection.ws ? "Streaming" : "Not connected" }}</span></div>' +
      '      </div>' +
      '      <mw-empty v-else icon="refresh-cw" title="Loading" subtitle="Reading node status from the bridge." />' +
      '    </div>' +
      '    <div>' +
      '      <div v-if="store.account" class="card">' +
      '        <div class="card__title">This node</div>' +
      '        <div style="display:flex;align-items:center;gap:12px">' +
      '          <mw-avatar :contact="accountContact" />' +
      '          <div>' +
      '            <div style="font-weight:650">{{ store.account.name }}</div>' +
      '            <div class="mono" style="color:var(--text-2);font-size:12px">{{ store.account.public_key }}</div>' +
      '          </div>' +
      '        </div>' +
      '      </div>' +
      '      <div class="card">' +
      '        <div class="card__title">Access token</div>' +
      '        <form @submit.prevent="saveToken">' +
      '          <label class="form-label">Access token' +
      '            <input class="input" type="password" v-model="token" autocomplete="off" placeholder="Bridge token" />' +
      '          </label>' +
      '          <p class="path-hint" style="margin-bottom:12px">' +
      '            Sent as a Bearer header on every request. Leave it empty when the bridge has no token.' +
      '          </p>' +
      '          <p v-if="tokenErr" class="path-hint path-hint--err">{{ tokenErr }}</p>' +
      '          <p v-else-if="tokenMsg" class="path-hint">{{ tokenMsg }}</p>' +
      '          <button class="btn btn--primary btn--block" type="submit" :disabled="tokenBusy">' +
      '            <mw-icon name="key-round" :size="18" :class="{ pinging: tokenBusy }" />' +
      '            {{ tokenBusy ? "Saving…" : "Save token" }}' +
      '          </button>' +
      '        </form>' +
      '      </div>' +
      '      <div class="card">' +
      '        <div class="card__title">About</div>' +
      '        <p style="color:var(--text-1);font-size:14px">' +
      '          MeshWarden dashboard — a PWA front end for your MeshCore companion node.' +
      '        </p>' +
      '      </div>' +
      '    </div>' +
      '  </div>' +
      "</div>",
  };
})();
