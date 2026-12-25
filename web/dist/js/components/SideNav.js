/* Left sidebar — full labeled nav on desktop, icon rail on tablet.
   Account block is pinned to the bottom. */

(function () {
  window.MW = window.MW || {};
  MW.components = MW.components || {};

  MW.components.SideNav = {
    name: "MwSideNav",
    data: function () {
      return {
        store: MW.store,
        items: [
          { to: "/map", icon: "map", label: "Map" },
          { to: "/contacts", icon: "users", label: "Contacts" },
          { to: "/channels", icon: "hash", label: "Channels" },
          { to: "/settings", icon: "settings", label: "Settings" },
        ],
      };
    },
    computed: {
      // store.account is null until the first load finishes.
      accountContact: function () {
        var a = this.store.account;
        if (!a) return null;
        return { public_key: a.public_key || "", adv_name: a.name || "Node", type: 1 };
      },
      // Builds of the two halves: daemon from /status, dashboard from /health.
      versions: function () {
        var h = this.store.health || {};
        return {
          daemon: this.store.daemonVersion || "",
          dashboard: h.version || "",
        };
      },
    },
    methods: {
      isActive: function (to) {
        return this.$route.path.startsWith(to);
      },
    },
    template:
      '<nav class="side-nav">' +
      '  <div class="side-nav__brand">' +
      '    <div class="side-nav__logo"><mw-icon name="radio-tower" :size="20" /></div>' +
      '    <div class="side-nav__brand-meta">' +
      '      <div class="side-nav__title">MeshWarden</div>' +
      '      <div class="side-nav__subtitle side-nav__subtitle--version" v-if="versions.daemon">daemon {{ versions.daemon }}</div>' +
      '      <div class="side-nav__subtitle side-nav__subtitle--version" v-if="versions.dashboard">dashboard {{ versions.dashboard }}</div>' +
      '    </div>' +
      '  </div>' +
      '  <div class="side-nav__items">' +
      '    <router-link v-for="item in items" :key="item.to" :to="item.to" custom v-slot="{ navigate }">' +
      '      <button class="nav-item" :class="{ \'is-active\': isActive(item.to) }" @click="navigate">' +
      '        <mw-icon :name="item.icon" :size="21" />' +
      '        <span class="nav-item__label">{{ item.label }}</span>' +
      '      </button>' +
      '    </router-link>' +
      '  </div>' +
      '  <div class="side-nav__account">' +
      '    <mw-avatar v-if="accountContact" :contact="accountContact" size="sm" />' +
      '    <mw-icon v-else name="circle-user-round" :size="20" />' +
      '    <div class="side-nav__account-meta">' +
      '      <div class="side-nav__account-name">{{ store.account ? store.account.name : "—" }}</div>' +
      '      <div v-if="store.account && store.account.role" class="side-nav__account-sub">{{ store.account.role }}</div>' +
      '    </div>' +
      '  </div>' +
      "</nav>",
  };
})();
