/* Repeater / room-server management.

   MeshCore remote admin is a CLI carried over text messages: a command goes
   out as a CLI_DATA message to the node, and the node answers with a
   CLI_DATA message that the daemon records like any other. So the console is
   just the contact's thread filtered to CLI traffic, plus a composer. */

(function () {
  window.MW = window.MW || {};
  MW.views = MW.views || {};

  // TxtType values that carry remote-admin traffic.
  var CLI_TYPES = { 1: 1, 3: 1 }; // CLI_DATA, CLI_CMD

  var QUICK = [
    { label: "Status", cmd: "status" },
    { label: "Neighbours", cmd: "neighbors" },
    { label: "ACL", cmd: "get acl" },
    { label: "Owner", cmd: "get owner" },
    { label: "Regions", cmd: "get regions" },
    { label: "Clock", cmd: "clock" },
    { label: "Version", cmd: "ver" },
    { label: "Help", cmd: "help" },
  ];

  MW.views.ManageView = {
    name: "MwManageView",
    props: { contact: { type: Object, required: true } },
    data: function () {
      return {
        store: MW.store,
        command: "",
        busy: false,
        error: "",
        quick: QUICK,
      };
    },
    computed: {
      key_: function () {
        return this.contact.public_key;
      },
      title: function () {
        return this.contact.type === 3 ? "Room server" : "Repeater";
      },
      // Commands and their replies, oldest first. Outbound CLI rows are the
      // commands; anything else in the thread is the node talking back.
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
      canSend: function () {
        return !!this.command.trim() && !this.busy;
      },
      logCount: function () {
        return this.log.length;
      },
    },
    watch: {
      logCount: function () {
        this.scrollToEnd();
      },
    },
    mounted: function () {
      this.store.loadThread("contact", this.key_);
      this.scrollToEnd();
    },
    methods: {
      scrollToEnd: function () {
        var self = this;
        this.$nextTick(function () {
          var el = self.$refs.log;
          if (el) el.scrollTop = el.scrollHeight;
        });
      },
      send: function (line) {
        var self = this;
        var cmd = (typeof line === "string" ? line : this.command).trim();
        if (!cmd || this.busy) return;
        this.busy = true;
        this.error = "";
        if (typeof line !== "string") this.command = "";
        this.store.sendRepeaterCommand(this.key_, cmd).then(function (r) {
          self.busy = false;
          if (!r.ok) self.error = r.error || "The node refused the command";
          self.scrollToEnd();
        });
      },
      run: function (q) {
        this.send(q.cmd);
      },
      back: function () {
        this.$router.push("/contacts/" + this.key_);
      },
    },
    template:
      '<div class="page">' +
      '  <button class="icon-btn only-mobile" @click="back" aria-label="Back">' +
      '    <mw-icon name="arrow-left" :size="20" />' +
      '  </button>' +
      '  <div class="detail-hero">' +
      '    <mw-avatar :contact="contact" size="lg" />' +
      '    <div class="detail-hero__name">{{ contact.adv_name }}</div>' +
      '    <mw-badge :type="contact.type" />' +
      '    <div class="detail-hero__key mono">{{ contact.public_key }}</div>' +
      '  </div>' +

      '  <div style="max-width:640px;margin:0 auto">' +
      '    <div class="card">' +
      '      <div class="card__head">' +
      '        <div class="card__title">{{ title }} console</div>' +
      '        <span class="path-hint">CLI over the mesh</span>' +
      '      </div>' +

      '      <div class="cli-log" ref="log">' +
      '        <p v-if="!log.length" class="cli-log__empty">' +
      '          No commands yet. Pick one below or type a command.' +
      '        </p>' +
      '        <div v-for="row in log" :key="row.key" class="cli-line" :class="\'cli-line--\' + row.kind">' +
      '          <span class="cli-line__prompt">{{ row.kind === "cmd" ? ">" : "" }}</span>' +
      '          <span class="cli-line__text">{{ row.text }}</span>' +
      '        </div>' +
      '      </div>' +

      '      <form class="cli-form" @submit.prevent="send()">' +
      '        <input class="input" v-model="command" placeholder="status" autocomplete="off" spellcheck="false" />' +
      '        <button class="btn btn--primary" type="submit" :disabled="!canSend">' +
      '          <mw-icon name="send" :size="16" />' +
      '        </button>' +
      '      </form>' +
      '      <p v-if="error" class="path-hint path-hint--err">{{ error }}</p>' +
      '    </div>' +

      '    <div class="card">' +
      '      <div class="card__title">Quick commands</div>' +
      '      <div class="action-row">' +
      '        <button v-for="q in quick" :key="q.cmd" class="action-btn" :disabled="busy" @click="run(q)">' +
      '          <span>{{ q.label }}</span>' +
      '        </button>' +
      '      </div>' +
      '    </div>' +
      '  </div>' +
      '</div>',
  };
})();
