/* /contacts/:key — resolves the right panel by contact kind:
     repeater/sensor → detail page
     companion       → conversation
     room server     → conversation (the room password gate is not backed by
                       the daemon yet, so it stays behind store.features.roomAuth)
   /contacts/:key/info forces the detail page (chat header info icon, list
   quick action). /contacts/:key/manage shows repeater management, which is
   hidden until store.features.manage is on. */

(function () {
  window.MW = window.MW || {};
  MW.views = MW.views || {};

  MW.views.ContactHome = {
    name: "MwContactHome",
    data: function () {
      return { store: MW.store };
    },
    computed: {
      key_: function () {
        return this.$route.params.key;
      },
      contact: function () {
        return this.store.getContact(this.key_);
      },
      forceInfo: function () {
        return this.$route.params.mode === "info";
      },
      forceManage: function () {
        return this.$route.params.mode === "manage";
      },
      mode: function () {
        var c = this.contact;
        if (!c) return this.store.ready ? "missing" : "loading";
        if (this.forceInfo) return "detail";
        if (this.forceManage && this.store.features.manage) return "manage";
        if (c.type === 1) return "chat";
        if (c.type === 3) {
          if (this.store.features.roomAuth && !this.store.isRoomAuthed(c.public_key)) return "auth";
          return "chat";
        }
        return "detail"; // repeater (2), sensor (4)
      },
    },
    template:
      '<mw-empty v-if="mode === \'loading\'" icon="refresh-cw" title="Loading" subtitle="Reading this contact from the node." />' +
      '<mw-empty v-else-if="mode === \'missing\'" icon="search" title="Contact not found" subtitle="No contact in this list has that public key." />' +
      '<mw-conversation v-else-if="mode === \'chat\'" scope="contact" :peer="key_" />' +
      '<mw-room-auth v-else-if="mode === \'auth\'" :contact="contact" />' +
      '<mw-manage v-else-if="mode === \'manage\'" :contact="contact" />' +
      '<mw-contact-detail v-else :contact="contact" />',
  };
})();
