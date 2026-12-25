/* Rich contact list row with quick actions.
   Quick actions (Ping / Settings / Fav) appear when the viewport is wide enough
   (CSS-controlled). Tapping anywhere else routes by contact type.

   A ping result shows as a small chip beside the name, so the action buttons
   keep their size and nothing overlaps. */

(function () {
  window.MW = window.MW || {};
  MW.components = MW.components || {};

  MW.components.ContactListItem = {
    name: "MwContactListItem",
    props: {
      contact: { type: Object, required: true },
      active: { type: Boolean, default: false },
    },
    data: function () {
      return {
        store: MW.store,
        pingBusy: false,
        pingMs: null,
        pingError: "",
      };
    },
    computed: {
      isFav: function () {
        return this.store.isFav(this.contact.public_key);
      },
      pingable: function () {
        return this.store.canPing(this.contact);
      },
      online: function () {
        var seen = this.contact.last_seen;
        if (seen == null) return false;
        return Date.now() / 1000 - seen < 3600;
      },
      seenText: function () {
        return this.contact.last_seen == null ? "never" : this.store.timeAgo(this.contact.last_seen);
      },
      lastMsg: function () {
        return this.store.lastMessage("contact", this.contact.public_key);
      },
      pingChip: function () {
        if (this.pingMs != null) {
          return { ok: true, text: this.pingMs + " ms", title: "Replied in " + this.pingMs + " ms" };
        }
        if (this.pingError) {
          var timeout = /no reply|timed out|deadline/i.test(this.pingError);
          return { ok: false, text: timeout ? "No reply" : "Failed", title: this.pingError };
        }
        return null;
      },
      pingTitle: function () {
        if (this.pingBusy) return "Pinging…";
        if (this.pingChip) return this.pingChip.title;
        return "Ping";
      },
    },
    methods: {
      open: function () {
        var c = this.contact;
        // Tap-through depends on contact kind (see router contract in plan).
        this.$router.push("/contacts/" + c.public_key);
      },
      openSettings: function () {
        // Repeaters and room servers open their admin pane; the info page is
        // reachable from there. Chat contacts have no admin, so they fall back
        // to info.
        var c = this.contact;
        var admin = c.type === 2 || c.type === 3;
        this.$router.push("/contacts/" + c.public_key + (admin ? "/admin" : "/info"));
      },
      doPing: function () {
        var self = this;
        if (this.pingBusy) return;
        this.pingBusy = true;
        this.pingError = "";
        this.pingMs = null;
        Promise.resolve(this.store.ping(this.contact.public_key)).then(
          function (res) {
            self.pingBusy = false;
            if (res && res.ok) {
              self.pingMs = res.ms != null ? res.ms : null;
              setTimeout(function () { self.pingMs = null; }, 5000);
            } else {
              self.pingError = (res && res.error) || "No reply within 5 seconds";
              setTimeout(function () { self.pingError = ""; }, 6000);
            }
          },
          function (err) {
            self.pingBusy = false;
            self.pingError = (err && err.message) || "Ping failed.";
            setTimeout(function () { self.pingError = ""; }, 6000);
          }
        );
      },
      toggleFav: function () {
        this.store.toggleFav(this.contact.public_key);
      },
    },
    template:
      '<div class="contact-item" :class="{ \'is-active\': active }" role="button" tabindex="0"' +
      '     @click="open" @keydown.enter="open">' +
      '  <mw-avatar :contact="contact" :online="online" />' +
      '  <div class="contact-item__meta">' +
      '    <div class="contact-item__name-row">' +
      '      <span class="contact-item__name">{{ contact.adv_name }}</span>' +
      '    </div>' +
      '    <div class="contact-item__sub">' +
      '      <span class="mono">{{ contact.public_key }}</span>' +
      '      <span v-if="lastMsg" class="preview">· {{ lastMsg.text }}</span>' +
      '      <span v-if="pingChip" class="ping-chip" :class="pingChip.ok ? \'ping-chip--ok\' : \'ping-chip--err\'"' +
      '            :title="pingChip.title">{{ pingChip.text }}</span>' +
      '      <span class="contact-item__seen">{{ seenText }}</span>' +
      '    </div>' +
      '  </div>' +
      '  <div class="contact-item__actions" @click.stop>' +
      '    <button v-if="pingable" class="icon-btn" :title="pingTitle" @click="doPing">' +
      '      <mw-icon name="satellite-dish" :size="18" :class="{ pinging: pingBusy }" />' +
      '    </button>' +
      '    <button v-if="pingable" class="icon-btn" title="Admin" @click="openSettings">' +
      '      <mw-icon name="settings" :size="18" />' +
      '    </button>' +
      '    <button class="icon-btn" :class="{ \'is-active\': isFav }" :title="isFav ? \'Unfavorite\' : \'Favorite\'" @click="toggleFav">' +
      '      <mw-icon name="star" :size="18" />' +
      '    </button>' +
      '  </div>' +
      "</div>",
  };
})();
