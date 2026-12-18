/*!
 * NextFab website banner. Shows the announcement staff set in the staff console (Website banner)
 * in nextfab.com's own announcement bar, at the top of every page. Add once, site-wide:
 *
 *   <script src="https://FORM-HOST/banner.js" async></script>
 *
 * It fills the theme's `.announcement-bar .message ul` with one item. With no banner set (or it's
 * turned off, or its date has passed), whatever WordPress has there is left alone. If the app
 * can't be reached the page simply shows no banner: nothing here can break the site.
 */
(function () {
  "use strict";
  if (!window.fetch || !window.URL) return;
  var RE = /\/banner\.js(\?|#|$)/;
  var script = document.currentScript;
  if (!script || !RE.test(script.src || "")) {
    script = null;
    var tags = document.getElementsByTagName("script");
    for (var i = 0; i < tags.length; i++) if (RE.test(tags[i].src || "")) { script = tags[i]; break; }
  }
  if (!script) return;
  var APP = new URL(script.src).origin;

  function safeHref(h) {
    try {
      var u = new URL(h, location.href);
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
    } catch { return null; }
  }

  function show(b) {
    var list = document.querySelector(".announcement-bar .message ul");
    if (!list || !b || !b.message) return;
    var li = document.createElement("li");
    li.appendChild(document.createTextNode(b.message + (b.link_url ? " " : "")));
    var href = b.link_url && safeHref(b.link_url);
    if (href) {
      var a = document.createElement("a");
      a.href = href;
      a.textContent = b.link_label || "Learn more";
      if (new URL(href).host !== location.host) { a.target = "_blank"; a.rel = "noopener"; }
      li.appendChild(a);
    }
    list.innerHTML = "";
    list.appendChild(li);
    list.setAttribute("data-nextfab-banner", "");
  }

  function load() {
    fetch(APP + "/api/banner", { credentials: "omit" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && d.banner) show(d.banner); })
      .catch(function () {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load);
  else load();
})();
