/* Reusable conversation view — used for companion chats, room-server chats
   (scope="contact") and channel conversations (scope="channel").
   Messages come from store.messages; this view asks the store for the thread
   on mount and whenever the peer changes. */

(function () {
  window.MW = window.MW || {};
  MW.components = MW.components || {};

  MW.components.ConversationView = {
    name: "MwConversation",
    props: {
      scope: { type: String, required: true }, // 'contact' | 'channel'
      peer: { type: String, required: true },  // pubkey prefix or channel id
    },
    data: function () {
      return {
        store: MW.store,
        draft: "",
        sending: false,
        sendError: "",
      };
    },
    computed: {
      threadKey: function () {
        return this.scope + ":" + this.peer;
      },
      thread: function () {
        return this.store.threads[this.threadKey] || { loading: false, error: null, loaded: false };
      },
      entity: function () {
        return this.scope === "channel"
          ? this.store.getChannel(this.peer)
          : this.store.getContact(this.peer);
      },
      title: function () {
        if (!this.entity) return this.store.ready ? "Not found" : "Loading…";
        if (this.scope !== "channel") return this.entity.adv_name;
        if (this.entity.type === "private" || (this.entity.name || "").toLowerCase() === "public") return this.entity.name;
        return "# " + this.entity.name;
      },
      channelIcon: function () {
        if (!this.entity || this.scope !== "channel") return "";
        if (this.entity.type === "private") return "lock";
        return (this.entity.name || "").toLowerCase() === "public" ? "globe" : "hash";
      },
      subtitle: function () {
        if (!this.entity) return "";
        if (this.scope === "channel") return "Channel slot " + this.entity.slot;
        var t = this.store.contactType(this.entity);
        var seen = this.entity.last_seen == null ? "never" : this.store.timeAgo(this.entity.last_seen);
        return t.label + " · seen " + seen;
      },
      items: function () {
        var store = this.store;
        var msgs = this.store.messagesFor(this.scope, this.peer);
        // Interleave day separators; keys must be stable so Vue patches in
        // place instead of re-creating every bubble (which replayed the
        // entrance animation on each send).
        var out = [], lastDay = null;
        msgs.forEach(function (m, i) {
          var day = store.dayLabel(m.ts);
          if (day !== lastDay) {
            out.push({ kind: "day", label: day, key: "d-" + day + "-" + i });
            lastDay = day;
          }
          var id = m.id != null ? m.id : m.key != null ? m.key : m.ts;
          out.push({ kind: "msg", msg: m, key: "m-" + id + "-" + i });
        });
        return out;
      },
      msgCount: function () {
        return this.store.messagesFor(this.scope, this.peer).length;
      },
      canSend: function () {
        return !!this.draft.trim() && !this.sending && !!this.entity;
      },
    },
    watch: {
      peer: function () {
        this.draft = "";
        this.sendError = "";
        this.load();
        this.scrollToEnd();
        if (this.scope === "channel") this.store.markChannelRead(this.peer);
      },
      scope: function () {
        this.sendError = "";
        this.load();
      },
      // Only jump to the bottom when a message arrives — not on unrelated
      // re-renders like typing in the composer.
      msgCount: function () {
        this.scrollToEnd();
      },
    },
    mounted: function () {
      this.load();
      this.scrollToEnd();
      if (this.scope === "channel") this.store.markChannelRead(this.peer);
    },
    methods: {
      load: function () {
        this.store.loadThread(this.scope, this.peer);
      },
      senderColor: function (sender) {
        var h = 0;
        for (var i = 0; i < sender.length; i++) h = (h * 31 + sender.charCodeAt(i)) | 0;
        h = Math.round((h % 360) * 137.508) % 360; // golden-angle spread
        return { color: "hsl(" + h + ", 75%, 72%)" };
      },
      send: function () {
        var self = this;
        var text = this.draft.trim();
        if (!text || this.sending || !this.entity) return;
        this.sending = true;
        this.sendError = "";
        this.draft = "";
        Promise.resolve(this.store.sendMessage(this.scope, this.peer, text)).then(
          function (res) {
            self.sending = false;
            if (res && res.ok) return;
            self.sendError = (res && res.error) || "The message was not sent.";
            if (!self.draft) self.draft = text; // keep the text so it isn't lost
          },
          function (err) {
            self.sending = false;
            self.sendError = (err && err.message) || "The message was not sent.";
            if (!self.draft) self.draft = text;
          }
        );
      },
      scrollToEnd: function () {
        var self = this;
        this.$nextTick(function () {
          var el = self.$refs.scroll;
          if (el) el.scrollTop = el.scrollHeight;
        });
      },
    },
    template:
      '<div class="convo">' +
      '  <div class="convo__header">' +
      '    <button class="icon-btn only-mobile" style="margin-right:-4px" @click="$router.push(scope === \'channel\' ? \'/channels\' : \'/contacts\')" aria-label="Back">' +
      '      <mw-icon name="arrow-left" :size="20" />' +
      '    </button>' +
      '    <div v-if="entity && scope === \'channel\'" class="channel-icon channel-icon--sm"' +
      '      :class="{ \'channel-icon--private\': entity.type === \'private\', \'channel-icon--public\': (entity.name || \'\').toLowerCase() === \'public\' && entity.type !== \'private\' }">' +
      '      <mw-icon :name="channelIcon" :size="16" />' +
      '    </div>' +
      '    <mw-avatar v-else-if="entity" :contact="entity" size="sm" />' +
      '    <div class="convo__header-meta">' +
      '      <div class="convo__header-name">{{ title }}</div>' +
      '      <div class="convo__header-sub">{{ subtitle }}</div>' +
      '    </div>' +
      '    <button v-if="scope === \'contact\' && entity" class="icon-btn" title="Contact details"' +
      '      @click="$router.push(\'/contacts/\' + peer + \'/info\')" aria-label="Contact details">' +
      '      <mw-icon name="info" :size="19" />' +
      '    </button>' +
      '  </div>' +
      '  <div class="convo__scroll" ref="scroll">' +
      '    <mw-empty v-if="!store.ready" icon="refresh-cw" title="Loading" subtitle="Reading this conversation from the node." />' +
      '    <template v-else>' +
      '      <template v-for="item in items" :key="item.key">' +
      '        <div v-if="item.kind === \'day\'" class="convo__day">{{ item.label }}</div>' +
      '        <div v-else class="msg" :class="\'msg--\' + item.msg.dir" :style="item.msg.pending ? { opacity: 0.55 } : null">' +
      '          <span v-if="item.msg.sender" class="msg__sender" :style="senderColor(item.msg.sender)">{{ item.msg.sender }}</span>' +
      '          {{ item.msg.text }}' +
      '          <span class="msg__time">{{ store.timeOfDay(item.msg.ts) }}</span>' +
      '        </div>' +
      '      </template>' +
      '      <mw-empty v-if="thread.error" icon="info" title="Could not load messages" :subtitle="thread.error">' +
      '        <button class="btn btn--ghost btn--sm" @click="load"><mw-icon name="refresh-cw" :size="14" /> Retry</button>' +
      '      </mw-empty>' +
      '      <mw-empty v-else-if="thread.loading && !items.length" icon="refresh-cw" title="Loading messages" subtitle="Fetching this thread from the node." />' +
      '      <mw-empty v-else-if="!items.length && !entity" icon="search" title="Not found" subtitle="This conversation has no matching contact or channel." />' +
      '      <mw-empty v-else-if="!items.length" icon="message-circle" title="No messages yet" subtitle="Nothing has been sent or received in this thread." />' +
      '    </template>' +
      '  </div>' +
      '  <div class="convo__composer">' +
      '    <div style="flex:1;min-width:0">' +
      '      <textarea class="convo__input" style="width:100%" rows="1" v-model="draft" placeholder="Message…"' +
      '        :disabled="sending" @keydown.enter.exact.prevent="send"></textarea>' +
      '      <p v-if="sendError" class="path-hint path-hint--err" style="margin-top:6px">{{ sendError }}</p>' +
      '    </div>' +
      '    <button class="convo__send" :disabled="!canSend" @click="send" aria-label="Send">' +
      '      <mw-icon name="send" :size="18" :class="{ pinging: sending }" />' +
      '    </button>' +
      '  </div>' +
      "</div>",
  };
})();
