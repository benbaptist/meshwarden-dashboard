/* Room-server entry point. The daemon has no room password endpoint yet
   (store.authRoom / store.isRoomAuthed are stubs), so there is nothing to ask
   for: go straight to the conversation. The component stays registered so
   ContactHome can bring the gate back once store.features.roomAuth is on. */

(function () {
  window.MW = window.MW || {};
  MW.views = MW.views || {};

  MW.views.RoomAuthView = {
    name: "MwRoomAuth",
    props: { contact: { type: Object, required: true } },
    template: '<mw-conversation scope="contact" :peer="contact.public_key" />',
  };
})();
