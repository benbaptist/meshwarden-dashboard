/* Room-server password gate. A room server only accepts messages from a
   client that logged in with its password; the daemon does the login and
   waits for the node's LOGIN_SUCCESS/LOGIN_FAILED push frame. */

(function () {
  window.MW = window.MW || {};
  MW.views = MW.views || {};

  MW.views.RoomAuthView = {
    name: "MwRoomAuth",
    props: { contact: { type: Object, required: true } },
    data: function () {
      return { store: MW.store, password: "", busy: false, error: "" };
    },
    computed: {
      canSubmit: function () {
        return !!this.password && !this.busy;
      },
    },
    methods: {
      submit: function () {
        var self = this;
        if (!this.canSubmit) return;
        this.busy = true;
        this.error = "";
        this.store.authRoom(this.contact.public_key, this.password).then(function (r) {
          self.busy = false;
          if (!r.ok) {
            self.error = r.error || "The room server refused the password";
            return;
          }
          self.password = "";
        });
      },
      // Reading a room does not need a login; only posting does.
      guest: function () {
        this.store.roomAuth[this.contact.public_key.toLowerCase()] = { guest: true };
      },
    },
    template:
      '<div class="page">' +
      '  <div class="auth-card">' +
      '    <div class="auth-card__icon"><mw-icon name="lock" :size="30" /></div>' +
      '    <div>' +
      '      <div class="detail-hero__name">{{ contact.adv_name }}</div>' +
      '      <p class="path-hint">This room server needs its password before it will accept messages from you.</p>' +
      '    </div>' +
      '    <form @submit.prevent="submit">' +
      '      <div class="field">' +
      '        <input class="input" type="password" v-model="password" placeholder="Room password" autocomplete="off" />' +
      '      </div>' +
      '      <button class="btn btn--primary btn--block" type="submit" :disabled="!canSubmit">' +
      '        {{ busy ? "Logging in…" : "Log in" }}' +
      '      </button>' +
      '    </form>' +
      '    <p v-if="error" class="path-hint path-hint--err">{{ error }}</p>' +
      '    <button class="btn btn--ghost btn--sm" @click="guest">Continue without logging in</button>' +
      '  </div>' +
      '</div>',
  };
})();
