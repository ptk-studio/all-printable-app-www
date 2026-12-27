/* ==========================================================================
   Analytics — Firebase / Google Analytics, behind consent.

   The site's promise to visitors is that their work stays on their machine,
   and that promise has to keep being true. So:

   - Nothing loads and no cookie is set until someone opts in. Decline, and
     the Firebase SDK is never even fetched.
   - The choice is remembered locally and can be changed from the footer.
   - Do Not Track or Global Privacy Control means no, whatever is clicked.
   - Switching off takes effect at once, in every open tab, with no reload.

   What is recorded, as of 2026-09-03, is three kinds of thing:

   - Arrivals — 'page_view', sent by init(), which names the page in the
     'maker' parameter: a maker, a landing page, a category, 'home' or 'pro'.
     Every served page calls init() except docs/404.html, which loads no
     script at all, so an arrival there is not recorded even as an arrival.
   - Interface choices — 'preset_applied', 'preset_locked', 'print',
     'copy_link', 'download_html', from core/studio.js: which maker, which
     layout, which paper size.
   - Consent and Pro interest — 'consent_choice' (action: allow; a decline
     records nothing, by design) and 'pro_click' (a click on any link to the
     Pro page, with the page's maker). No parameters beyond the whitelist.
   - The subscription funnel — 'checkout_start', 'checkout_return',
     'checkout_error', 'pro_signin_start', 'pro_pending', 'billing_portal',
     'pro_activated', from pro.js and core/account.js.

   Never the content, and that holds across all three — no event text, habit
   names, addresses, word lists or photos. Parameters are whitelisted, not
   filtered (ALLOWED, below), so a careless call site cannot leak a user's
   own text. The two the funnel added are closed sets rather than free
   strings: 'mode' is one of three words from AP.account.checkoutMode(), and
   'result' is read off the return URL through a (done|cancelled) regex. No
   amount, no email, no Stripe id.

   Set DEFAULT_ON to true to make analytics opt-OUT instead. That is a policy
   decision with legal weight in the EU, so it is deliberately one constant in
   one place rather than something scattered through the code.
   ========================================================================== */
window.AP = window.AP || {};
(function () {
  var DEFAULT_ON = false;
  var CHOICE_KEY = 'ap.analytics.consent';
  var SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';

  var CONFIG = {
    apiKey: 'AIzaSyDqgs48WXHijg0D0e14fjifzcyZ_cooOf4',
    authDomain: 'ptk-studio-allprintable.firebaseapp.com',
    projectId: 'ptk-studio-allprintable',
    storageBucket: 'ptk-studio-allprintable.firebasestorage.app',
    messagingSenderId: '503847557525',
    appId: '1:503847557525:web:48c7d3f9cc08d3188cbe9c',
    measurementId: 'G-8KW8B8XRSJ'
  };

  /* Event parameters that may be sent. Anything else is dropped — a
     whitelist, so a careless call site cannot leak a user's own text. */
  var ALLOWED = [
    'maker', 'preset', 'layout', 'type', 'paper', 'orientation', 'theme',
    'pages', 'action', 'stock', 'difficulty', 'countries',
    /* Subscription funnel. Every one of these is a fixed word chosen in code
       — 'done', 'cancelled', 'functions' — never anything a user typed, and
       never an amount, an email or a Stripe id. */
    'result', 'mode'
  ];

  var queue = [], ready = false, logEventFn = null, analyticsRef = null;

  function stored() {
    try { return localStorage.getItem(CHOICE_KEY); } catch (e) { return null; }
  }
  function remember(value) {
    try { localStorage.setItem(CHOICE_KEY, value); } catch (e) {}
  }

  function granted() {
    var choice = stored();
    if (choice === 'yes') return true;
    if (choice === 'no') return false;
    return DEFAULT_ON;
  }

  /* Do Not Track and Global Privacy Control are respected as a "no", and we
     do not even ask. */
  function refused() {
    return navigator.doNotTrack === '1' || window.doNotTrack === '1' ||
           navigator.globalPrivacyControl === true;
  }

  function allowed() { return granted() && !refused(); }

  /* Code Google has already loaded sends on its own, without track().
     'ga-disable-<id>' is Google's opt-out switch for that. */
  function applyChoice() {
    window['ga-disable-' + CONFIG.measurementId] = !allowed();
    if (!allowed()) queue.length = 0;
  }

  /* The switch does not cover events Google's tag has already batched: it
     still sends them a few seconds later. So while the choice is off, hits to
     the collection hosts are dropped on the way out. Everything else passes. */
  var HIT = /(^|\.)(google-analytics\.com|analytics\.google\.com|doubleclick\.net)$/;
  var guarded = false;
  function held(target) {
    if (allowed()) return false;
    try { return HIT.test(new URL(target && target.url || target, location.href).hostname); }
    catch (e) { return false; }
  }
  function guardHits() {
    if (guarded) return;
    guarded = true;
    var beacon = navigator.sendBeacon, request = window.fetch;
    if (beacon) navigator.sendBeacon = function (url, data) {
      return held(url) ? true : beacon.call(navigator, url, data);
    };
    if (request) window.fetch = function (input, init) {
      return held(input) ? Promise.resolve(new Response(null, { status: 204 })) : request.call(window, input, init);
    };
  }

  function clean(params) {
    var out = {};
    Object.keys(params || {}).forEach(function (k) {
      if (ALLOWED.indexOf(k) === -1) return;
      var v = params[k];
      if (typeof v === 'string') v = v.slice(0, 64);
      out[k] = v;
    });
    return out;
  }

  function load() {
    if (ready || logEventFn) return;
    logEventFn = true;   /* guard against a second load while importing */
    guardHits();         /* before Google's code can take its own reference */
    Promise.all([
      import(SDK + 'firebase-app.js'),
      import(SDK + 'firebase-analytics.js')
    ]).then(function (mods) {
      /* Switched off while the SDK was on its way: do not start it. */
      if (!allowed()) { logEventFn = null; return; }
      var app = mods[0].initializeApp(CONFIG);
      analyticsRef = mods[1].getAnalytics(app);
      logEventFn = mods[1].logEvent;
      ready = true;
      queue.splice(0).forEach(function (item) {
        logEventFn(analyticsRef, item[0], item[1]);
      });
    }).catch(function () {
      /* Blocked by an extension, offline, or CDN unreachable. The site does
         not depend on analytics, so this is not worth surfacing. */
      logEventFn = null;
    });
  }

  AP.analytics = {
    /* Call once per page with the maker's name. */
    init: function (maker) {
      AP.analytics.maker = maker || 'site';
      if (refused()) { remember('no'); return; }
      if (granted()) load();
      AP.analytics.track('page_view', { maker: AP.analytics.maker });
      renderBanner();
      watchProLinks();
    },

    track: function (name, params) {
      if (!allowed()) return;
      var payload = clean(params);
      if (AP.analytics.maker && !payload.maker) payload.maker = AP.analytics.maker;
      if (ready) logEventFn(analyticsRef, name, payload);
      else { queue.push([name, payload]); load(); }
    },

    setConsent: function (yes) {
      if (refused()) yes = false;
      remember(yes ? 'yes' : 'no');
      applyChoice();
      if (yes) {
        load();
        AP.analytics.track('consent_choice', { action: 'allow' });
        AP.analytics.track('page_view', { maker: AP.analytics.maker });
      }
      var bar = document.getElementById('consent-bar');
      if (bar) bar.remove();
      var link = document.getElementById('privacy-link');
      if (link) link.textContent = privacyLabel();
    },

    isOn: granted
  };

  /* The same choice, changed in another tab. */
  window.addEventListener('storage', function (e) {
    if (e.key !== CHOICE_KEY && e.key !== null) return;
    applyChoice();
    var link = document.getElementById('privacy-link');
    if (link) link.textContent = privacyLabel();
  });

  /* One delegated listener: any link to the Pro page counts as a click of
     interest. Sent only when consent is on (track() checks). */
  var proWatched = false;
  function watchProLinks() {
    if (proWatched) return;
    proWatched = true;
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      var path;
      try { path = new URL(a.getAttribute('href'), location.href).pathname; }
      catch (err) { return; }
      if (/^\/pro\/?$/.test(path) && AP.analytics.maker !== 'pro') {
        AP.analytics.track('pro_click');
      }
    });
  }

  function privacyLabel() {
    return granted() ? 'Usage stats: on' : 'Usage stats: off';
  }

  /* ---- The ask ------------------------------------------------------------ */
  function renderBanner() {
    if (refused() || stored()) return;          /* already decided */
    if (document.getElementById('consent-bar')) return;

    var bar = document.createElement('div');
    bar.id = 'consent-bar';
    bar.className = 'consent-bar no-print';
    bar.innerHTML =
      '<p>What you make stays on your device unless you save it to an account. ' +
      'May we count page and feature usage, so we know which printables to build next? ' +
      'Never your content. <a href="/privacy/">Privacy</a></p>' +
      '<div class="consent-actions">' +
        '<button class="btn btn-sm" data-consent="no">No thanks</button>' +
        '<button class="btn btn-sm btn-primary" data-consent="yes">Allow</button>' +
      '</div>';
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('[data-consent]');
      if (b) AP.analytics.setConsent(b.dataset.consent === 'yes');
    });
    document.body.appendChild(bar);
  }

  /* A permanent way to change the answer, in the .site-footer or the
     sidebar foot. */
  AP.analytics.consentLink = function () {
    var a = document.createElement('button');
    a.id = 'privacy-link';
    a.className = 'linkish';
    a.type = 'button';
    a.textContent = privacyLabel();
    a.addEventListener('click', function () {
      AP.analytics.setConsent(!granted());
      a.textContent = privacyLabel();
      /* Content pages do not load util.js; the label alone tells them. */
      if (AP.toast) AP.toast(granted() ? 'Usage stats on — thank you' : 'Usage stats off');
    });
    return a;
  };

  /* Every page that loads this file gets the switch at the bottom. Pages
     with their own slot (the makers, the all-printable.com home page) have
     filled it by DOMContentLoaded and are left alone. */
  function mountFooterLink() {
    if (document.getElementById('privacy-link')) return;
    var foot = document.querySelector('.site-footer .row-wrap') ||
      document.querySelector('.site-footer');
    if (foot) foot.appendChild(AP.analytics.consentLink());
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountFooterLink);
  } else {
    mountFooterLink();
  }
})();
