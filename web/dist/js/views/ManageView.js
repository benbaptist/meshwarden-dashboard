/* Repeater management. The remote-admin API is not there yet, so the route
   falls back to the detail page instead of a placeholder screen. Kept
   registered for when store.features.manage turns on. */

(function () {
  window.MW = window.MW || {};
  MW.views = MW.views || {};

  MW.views.ManageView = {
    name: "MwManageView",
    props: { contact: { type: Object, required: true } },
    template: '<mw-contact-detail :contact="contact" />',
  };
})();
