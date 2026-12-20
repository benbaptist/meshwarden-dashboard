/* Mobile top bar — view title + account shortcut (desktop hides it via CSS). */

(function () {
  window.MW = window.MW || {};
  MW.components = MW.components || {};

  MW.components.TopBar = {
    name: "MwTopBar",
    data: function () {
      return { store: MW.store };
    },
    computed: {
      title: function () {
        return this.$route.meta.title || "MeshWarden";
      },
      // store.account is null until the first load finishes.
      accountContact: function () {
        var a = this.store.account;
        if (!a) return null;
        return { public_key: a.public_key || "", adv_name: a.name || "Node", type: 1 };
      },
    },
    template:
      '<header class="top-bar top-bar--mobile-only">' +
      '  <div class="side-nav__logo" style="width:32px;height:32px"><mw-icon name="radio-tower" :size="16" /></div>' +
      '  <div class="top-bar__title">{{ title }}</div>' +
      '  <router-link to="/settings" custom v-slot="{ navigate }">' +
      '    <button class="icon-btn" title="Settings" @click="navigate">' +
      '      <mw-avatar v-if="accountContact" :contact="accountContact" size="sm" />' +
      '      <mw-icon v-else name="circle-user-round" :size="20" />' +
      '    </button>' +
      '  </router-link>' +
      "</header>",
  };
})();
