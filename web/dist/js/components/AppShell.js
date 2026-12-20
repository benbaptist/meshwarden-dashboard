/* Root layout: sidebar (tablet/desktop) or top bar + bottom nav (mobile),
   with the routed view in between. Consistent across all views.
   Also owns the two global banners: the store error (with Retry) and the
   daemon/device connection state. */

(function () {
  window.MW = window.MW || {};
  MW.components = MW.components || {};

  // store.error is a plain message string (see the wiring contract), so a
  // 401 can only be recognised by its wording.
  var AUTH_ERROR = /unauthori[sz]ed|\b401\b|bearer|token/i;

  MW.components.AppShell = {
    name: "MwAppShell",
    data: function () {
      return { store: MW.store };
    },
    computed: {
      authError: function () {
        return AUTH_ERROR.test(this.store.error || "");
      },
      connectionDown: function () {
        if (!this.store.ready) return false;
        var c = this.store.connection || {};
        return !c.daemon || !c.device;
      },
      connectionText: function () {
        var c = this.store.connection || {};
        if (!c.daemon && !c.device) return "Daemon and radio offline — device commands are unavailable.";
        if (!c.daemon) return "Daemon offline — device commands are unavailable.";
        return "Radio offline — the daemon is up, but the device is not connected.";
      },
    },
    template:
      '<div class="app-shell">' +
      '  <mw-side-nav />' +
      '  <div class="app-main">' +
      '    <mw-top-bar />' +
      '    <main class="app-view">' +
      '      <div v-if="store.error" class="card" style="margin:var(--sp-3);border-color:var(--danger)">' +
      '        <div style="display:flex;gap:var(--sp-3);align-items:center;flex-wrap:wrap">' +
      '          <mw-icon name="info" :size="18" style="color:var(--danger);flex:none" />' +
      '          <span style="flex:1;min-width:180px;font-size:13.5px;color:var(--text-0)">{{ store.error }}</span>' +
      '          <router-link v-if="authError" to="/settings" custom v-slot="{ navigate }">' +
      '            <button class="btn btn--primary btn--sm" @click="navigate"><mw-icon name="key-round" :size="14" /> Settings</button>' +
      '          </router-link>' +
      '          <button class="btn btn--ghost btn--sm" @click="store.refresh()" :disabled="store.loading">' +
      '            <mw-icon name="refresh-cw" :size="14" :class="{ pinging: store.loading }" /> Retry' +
      '          </button>' +
      '        </div>' +
      '      </div>' +
      '      <div v-else-if="connectionDown" class="card" style="margin:var(--sp-3);border-color:var(--amber)">' +
      '        <div style="display:flex;gap:var(--sp-3);align-items:center;flex-wrap:wrap">' +
      '          <mw-icon name="radio-tower" :size="18" style="color:var(--amber);flex:none" />' +
      '          <span style="flex:1;min-width:180px;font-size:13.5px;color:var(--text-0)">{{ connectionText }}</span>' +
      '        </div>' +
      '      </div>' +
      '      <router-view />' +
      '    </main>' +
      '  </div>' +
      '  <mw-bottom-nav />' +
      "</div>",
  };
})();
