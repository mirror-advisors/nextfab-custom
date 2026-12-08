/*!
 * NextFab sign-up form embed. Paste on a WordPress page (Custom HTML block):
 *
 *   <div data-nextfab-form="membership-sign-up" data-type="membership"></div>
 *   <script src="https://FORM-HOST/embed.js" async></script>
 *
 * data-type:           membership | group | maker-series (a ?type= in the page URL wins)
 * data-scroll-offset:  pixels to leave above the form when scrolling to it (sticky header). Default 100.
 *
 * What it does: loads the form in an iframe, grows the iframe to fit the form (no inner
 * scrollbar), scrolls the page to errors, and opens Stripe's payment page in the whole
 * tab (Stripe won't load inside an iframe). Page URL parameters plan, addon, course, group
 * and type are passed to the form, as are links that come back from Stripe (nf_resume).
 */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || !window.URL || !window.postMessage) return;
  var APP = new URL(script.src).origin;
  // Where the form may send the whole tab. Anything else is ignored.
  var NAV_ORIGINS = [APP, "https://checkout.stripe.com"];
  var PASS = ["plan", "addon", "course", "group"];

  function mount(el) {
    if (el.getAttribute("data-nextfab-mounted")) return;
    var form = el.getAttribute("data-nextfab-form") || "membership-sign-up";
    if (!/^[a-z0-9-]+$/.test(form)) return;
    el.setAttribute("data-nextfab-mounted", "1");

    var page = new URL(window.location.href);
    var src = new URL(APP + "/embed/" + form);
    var type = page.searchParams.get("type") || el.getAttribute("data-type");
    if (type) src.searchParams.set("type", type);
    PASS.forEach(function (k) { var v = page.searchParams.get(k); if (v) src.searchParams.set(k, v); });
    var resume = page.searchParams.get("nf_resume");
    if (resume) {
      src.searchParams.set("resume", resume);
      // The token opens the member's entries: keep it out of the address bar, later analytics hits and shared links.
      if (window.history && history.replaceState) {
        var clean = new URL(page.href);
        clean.searchParams.delete("nf_resume");
        history.replaceState(history.state, "", clean.href);
      }
    }
    var back = new URL(page.href);
    back.hash = "";
    back.searchParams.delete("nf_resume");
    src.searchParams.set("return", back.href);

    var frame = document.createElement("iframe");
    frame.src = src.href;
    frame.title = el.getAttribute("data-title") || "NextFab membership sign-up";
    frame.setAttribute("scrolling", "no");
    frame.style.cssText = "display:block;width:100%;border:0;min-height:600px;height:2400px;";
    el.appendChild(frame);

    var offset = parseInt(el.getAttribute("data-scroll-offset") || "100", 10) || 0;
    var hello = function () { if (frame.contentWindow) frame.contentWindow.postMessage({ type: "nf:hello" }, APP); };
    frame.addEventListener("load", hello);

    window.addEventListener("message", function (e) {
      if (e.origin !== APP || e.source !== frame.contentWindow) return;
      var d = e.data || {};
      if (d.type === "nf:ready") hello();
      else if (d.type === "nf:height" && d.height > 0) {
        frame.style.height = Math.ceil(d.height) + "px";
      } else if (d.type === "nf:scroll") {
        var top = frame.getBoundingClientRect().top + window.pageYOffset + (Number(d.top) || 0) - offset;
        window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      } else if (d.type === "nf:navigate" && typeof d.url === "string") {
        var url;
        try { url = new URL(d.url); } catch (_) { return; }
        if (NAV_ORIGINS.indexOf(url.origin) === -1) return;
        frame.contentWindow.postMessage({ type: "nf:navigating" }, APP);
        window.location.href = url.href;
      }
    });
  }

  function mountAll() {
    var els = document.querySelectorAll("[data-nextfab-form]");
    for (var i = 0; i < els.length; i++) mount(els[i]);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAll);
  else mountAll();
})();
