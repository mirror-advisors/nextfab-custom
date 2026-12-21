/*!
 * NextFab sign-up form embed. Paste on a WordPress page (Custom HTML block):
 *
 *   <div data-nextfab-form="membership-sign-up" data-type="membership" data-app="https://FORM-HOST"></div>
 *   <script src="https://FORM-HOST/embed.js" async></script>
 *
 * data-app:            where the form is hosted. Optional when this script is loaded from there,
 *                      but keep it: optimisers (WP Rocket "delay JS", Cloudflare Rocket Loader,
 *                      JS combining) can hide or move the script tag.
 * data-type:           membership | group | maker-series (a ?type= in the page URL wins)
 * data-scroll-offset:  pixels to leave above the form when scrolling to it (sticky header). Default 100.
 *
 * What it does: loads the form in an iframe, grows the iframe to fit the form (no inner
 * scrollbar), scrolls the page to errors, and opens Stripe's payment page in the whole
 * tab (Stripe won't load inside an iframe). Page URL parameters plan, addon, course, group
 * and type are passed to the form, as is #nf_resume=… on links back from Stripe.
 *
 * Gift card form (data-nextfab-form="gift"): after payment Stripe returns to this page with
 * #nf_gift=<id>.<key>, and the gift card (confirmation) is shown in place of the form.
 */
(function () {
  "use strict";
  if (!window.URL || !window.postMessage) return;
  var EMBED_JS = /\/embed\.js(\?|#|$)/;
  // currentScript is null when an optimiser runs the script later, and points elsewhere when
  // scripts are combined into one file. Only trust a tag whose src really is embed.js.
  var script = document.currentScript;
  if (!script || !EMBED_JS.test(script.src || "")) {
    script = null;
    var tags = document.getElementsByTagName("script");
    for (var i = 0; i < tags.length; i++) if (EMBED_JS.test(tags[i].src || "")) { script = tags[i]; break; }
  }
  var SCRIPT_APP = script ? new URL(script.src).origin : null;
  // term / *_add: what nextfab.com's /join page ("Sign Up Now") sends for the chosen plan and add-ons.
  var PASS = ["plan", "addon", "addons", "course", "group", "gift", "term", "credit_add", "adobe_add", "shipping_add", "24access_add"];

  function appOrigin(el) {
    var attr = el.getAttribute("data-app");
    if (!attr) return SCRIPT_APP;
    try {
      var u = new URL(attr);
      return u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1" ? u.origin : null;
    } catch { return null; }
  }

  // The token that reopens a member's entries arrives in the fragment (#nf_resume=…), which
  // browsers never send to servers. Older links used ?nf_resume=; both are read, then cleared.
  function takeFromUrl(page, name) {
    var hash = new URLSearchParams(page.hash.replace(/^#/, ""));
    var token = hash.get(name) || page.searchParams.get(name);
    if (!token) return null;
    hash.delete(name);
    var clean = new URL(page.href);
    clean.searchParams.delete(name);
    clean.hash = hash.toString();
    if (window.history && history.replaceState) history.replaceState(history.state, "", clean.href);
    return token;
  }
  function takeResume(page) { return takeFromUrl(page, "nf_resume"); }

  function mount(el) {
    if (el.getAttribute("data-nextfab-mounted")) return;
    var form = el.getAttribute("data-nextfab-form") || "membership-sign-up";
    if (!/^[a-z0-9-]+$/.test(form)) return;
    var APP = appOrigin(el);
    if (!APP) {
      if (window.console) console.warn("NextFab form: add data-app=\"https://FORM-HOST\" to the form's <div>.");
      return;
    }
    // Where the form may send the whole tab. Anything else is ignored.
    var NAV_ORIGINS = [APP, "https://checkout.stripe.com"];
    el.setAttribute("data-nextfab-mounted", "1");

    var page = new URL(window.location.href);
    var src = new URL(APP + "/embed/" + form);
    // Back from paying for a gift card: show the gift card instead of the form.
    var paidGift = form === "gift" ? takeFromUrl(page, "nf_gift") : null;
    var dot = paidGift ? paidGift.indexOf(".") : -1;
    if (dot > 0) {
      src = new URL(APP + "/embed/gift/thank-you");
      src.searchParams.set("g", paidGift.slice(0, dot));
      src.searchParams.set("k", paidGift.slice(dot + 1));
    }
    var type = page.searchParams.get("type") || el.getAttribute("data-type");
    if (type) src.searchParams.set("type", type);
    PASS.forEach(function (k) { var v = page.searchParams.get(k); if (v) src.searchParams.set(k, v); });
    var resume = takeResume(page);
    if (resume) src.searchParams.set("resume", resume);
    var back = new URL(page.href);
    back.hash = "";
    back.searchParams.delete("nf_resume");
    src.searchParams.set("return", back.href);

    var frame = document.createElement("iframe");
    frame.src = src.href;
    frame.title = el.getAttribute("data-title") || "NextFab membership sign-up";
    // No scrolling="no": until the form reports its height the frame scrolls, so a form taller
    // than the starting height (phones) stays usable even if the height messages never arrive.
    frame.style.cssText = "display:block;width:100%;border:0;min-height:600px;height:" + (window.innerWidth < 640 ? 3600 : 2400) + "px;";
    el.appendChild(frame);

    var offset = parseInt(el.getAttribute("data-scroll-offset") || "100", 10) || 0;
    // Tells the form which part of it is on screen, so its order summary can stay in view
    // (CSS sticky can't work inside a frame that is as tall as the form).
    var sendView = function () {
      if (!frame.contentWindow) return;
      var r = frame.getBoundingClientRect();
      frame.contentWindow.postMessage({ type: "nf:viewport", top: -r.top, height: window.innerHeight, offset: offset }, APP);
    };
    var queued = false;
    var onView = function () {
      if (queued) return;
      queued = true;
      (window.requestAnimationFrame || setTimeout)(function () { queued = false; sendView(); });
    };
    window.addEventListener("scroll", onView, { passive: true });
    window.addEventListener("resize", onView);
    var hello = function () { if (frame.contentWindow) frame.contentWindow.postMessage({ type: "nf:hello" }, APP); sendView(); };
    frame.addEventListener("load", hello);

    window.addEventListener("message", function (e) {
      if (e.origin !== APP || e.source !== frame.contentWindow) return;
      var d = e.data || {};
      if (d.type === "nf:ready") hello();
      else if (d.type === "nf:height" && d.height > 0) {
        frame.style.height = Math.ceil(d.height) + "px";
        onView();
      } else if (d.type === "nf:scroll") {
        var top = frame.getBoundingClientRect().top + window.pageYOffset + (Number(d.top) || 0) - offset;
        window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      } else if (d.type === "nf:navigate" && typeof d.url === "string") {
        var url;
        try { url = new URL(d.url); } catch { return; }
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
