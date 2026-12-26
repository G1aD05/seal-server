/* Seal filter engine: the ad/tracker rules and matching, taken from gust.html. No DOM, no storage:
   callers pass in the user's filter text. Loads as a classic script (window.SealFilters). */
(function (root) {
'use strict';

  const SKIP_DOMAINS = [
      // Search and advertising providers
      'google-analytics.com', 'googletagmanager.com', 'doubleclick.net',
      'googlesyndication.com', 'googleadservices.com', 'adservice.google.',
      'pagead2.googlesyndication.com', 'adwords.google.com', 'afs.google.com',
      'afs.googlesyndication.com',
      // Social-network advertising providers
      'facebook.net', 'fbcdn.net', 'an.facebook.com', 'pixel.facebook.com',
      'connect.facebook.net',
      // Analytics / tracking generic
      'analytics.', 'tracking.', 'tracker.', 'telemetry.',
      // Ad networks
      'adcolony.com', 'adnxs.com', 'adroll.com', 'media.net', 'adservetx.media.net',
      'static.media.net', 'criteo.com', 'criteo.net', 'rubiconproject.com',
      'openx.net', 'pubmatic.com', 'casalemedia.com', 'indexww.com',
      'lijit.com', 'sovrn.com', 'sharethrough.com', 'triplelift.com',
      'appnexus.com', 'taboola.com', 'outbrain.com', 'revcontent.com',
      'mgid.com', 'bidswitch.net', 'smartadserver.com', 'advertising.com',
      'mediavine.com', 'playwire.com', 'intergi.com', 'prebid.org',
      'id5-sync.com', 'adthrive.com', 'raptive.com', 'freestar.com',
      'pub.network', 'snigelweb.com', 'ezoic.net', 'nitropay.com',
      'venatusmedia.com', '33across.com', 'amazon-adsystem.com',
      'confiant-integrations.net', 'doubleverify.com', 'moatads.com',
      'iasds01.com', 'adsafeprotected.com',
      'ads.yahoo.com', 'geo.yahoo.com', 'udcm.yahoo.com', 'log.fc.yahoo.com',
      'gemini.yahoo.com', 'adtech.yahooinc.com',
      // Ad network filters
      'ads-api.tiktok.com', 'analytics-sg.tiktok.com', 'ads-sg.tiktok.com',
      'business-api.tiktok.com', 'log.byteoversea.com',
      // Twitter/X ads
      'static.ads-twitter.com', 'ads-api.twitter.com',
      // Social network ad events
      'log.pinterest.com', 'trk.pinterest.com',
      'events.reddit.com', 'events.redditmedia.com',
      // Mouseflow / session recording
      'mouseflow.com', 'cdn.mouseflow.com', 'gtm.mouseflow.com',
      'api.mouseflow.com', 'tools.mouseflow.com', 'cdn-test.mouseflow.com',
      // Freshmarketer / Freshworks
      'freshmarketer.com', 'fwtracks.freshmarketer.com', 'claritybt.freshmarketer.com',
      // Lucky Orange
      'luckyorange.com', 'luckyorange.net',
      // Hotjar
      'hotjar.com', 'hotjar.io', 'events.hotjar.io',
      // Sentry / error tracking
      'sentry.io', 'sentry-cdn.com', 'browser.sentry-cdn.com', 'app.getsentry.com',
      // Yandex ads / metrics
      'adfstat.yandex.ru', 'appmetrica.yandex.ru', 'metrika.yandex.ru',
      'adfox.yandex.ru', 'mc.yandex.ru',
      // Xiaomi / OPPO / Realme telemetry
      'api.ad.xiaomi.com', 'data.mistat.xiaomi.com', 'data.mistat.india.xiaomi.com',
      'data.mistat.rus.xiaomi.com', 'sdkconfig.ad.xiaomi.com',
      'sdkconfig.ad.intl.xiaomi.com', 'iot-eu-logser.realme.com',
      'iot-logser.realme.com', 'adsfs.oppomobile.com',
      // Retail ad events
      'adsystem.amazon.', 'aax.amazon.', 'analyticsengine.s3.amazonaws.com',
      'adtago.s3.amazonaws.com',
      // Misc tracking / analytics
      'bugsnag.com', 'newrelic.com', 'segment.com', 'mixpanel.com',
      'amplitude.com', 'heap.io', 'intercom.io', 'intercomcdn.com',
      'fullstory.com', 'logrocket.com', 'inspectlet.com', 'mouseflow.com',
      'optimizely.com', 'vwo.com', 'crazyegg.com', 'clicktale.net',
      'quantserve.com', 'scorecardresearch.com', 'comscore.com',
      'chartbeat.com', 'chartbeat.net', 'parsely.com',
      'clarity.ms', 'bing.com/bat.js', 'bat.bing.com',
      'snap.licdn.com', 'px.ads.linkedin.com', 'linkedin.com/px',
      'stats.wp.com', 'pixel.wp.com',
      // Umami / self-hosted analytics (seen in test logs)
      'umami.priorato.org',
      // Game portal ad/interstitial & anti-adblock wall scripts
      'getadmiral.com', 'admiral.com', 'd1jnah55gjr3f2.cloudfront.net', 'playgama.com/prebid-renderers/', 'ssp.playgama.com',
      // Generic subpath patterns
      'pagead', 'adsystem', 'ads.', 'adservice.',
  ];

  const DEFAULT_BLOCKED_SELECTORS = [
      'iframe[src*="googleads"]', 'iframe[src*="doubleclick"]',
      '.ad-banner', '.ad-box', '.ad-container', '.ad-wrapper', '.ad-slot', '.advertisement',
      '#ads', '#google_ads_frame', '#carbonads',
      'ins.adsbygoogle', 'div[data-ad-slot]', 'div[data-ad-unit]'
  ];

  function matchesNetworkFilter(url, filter) {
      let target;
      if (url && typeof url === 'object' && typeof url.hostname === 'string' && typeof url.pathname === 'string') {
          target = url;
      } else {
          try { target = new URL(url); } catch { return false; }
      }
      const host = target.hostname.toLowerCase();
      const path = target.pathname.toLowerCase();
      let rule = String(filter && typeof filter === 'object' ? filter.match : (filter || ''))
          .trim().toLowerCase().replace(/^\|\|/, '').replace(/\^$/, '');
      if (!rule) return false;
      const hostMatchesRule = ruleHost => {
          if (ruleHost.endsWith('.')) {
              const wanted = ruleHost.slice(0, -1).split('.').filter(Boolean);
              const labels = host.split('.');
              return wanted.length > 0 && labels.some((_, i) =>
                  wanted.every((label, j) => labels[i + j] === label));
          }
          return host === ruleHost || host.endsWith('.' + ruleHost);
      };

      if (/^https?:\/\//.test(rule)) {
          try {
              const ruleUrl = new URL(rule);
              const ruleHost = ruleUrl.hostname.toLowerCase();
              const hostMatches = hostMatchesRule(ruleHost);
              return hostMatches && (ruleUrl.pathname === '/' || path.startsWith(ruleUrl.pathname.toLowerCase()));
          } catch { return false; }
      }

      const slash = rule.indexOf('/');
      if (slash >= 0) {
          const ruleHost = rule.slice(0, slash);
          const rulePath = rule.slice(slash);
          if (!ruleHost) return path.includes(rulePath);
          const hostMatches = hostMatchesRule(ruleHost);
          return hostMatches && path.includes(rulePath);
      }

      if (rule.includes('.')) {
          return hostMatchesRule(rule);
      }
      return host.split('.').includes(rule) || path.includes(rule);
  }

/* Adblock-style lines: "||host^" or "/path" block requests; "##.sel" or a bare selector hides elements. */
function parseFilters(text) {
  const network = [], cosmetic = [];
  String(text || '').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('!')).forEach(l => {
    if (l.startsWith('##')) cosmetic.push(l.slice(2));
    else if (l.startsWith('||') || l.startsWith('/') || !/[#.\[:]/.test(l) || l.includes('^')) {
      const c = l.replace(/^\|\|/, '').replace(/\^$/, '').replace(/^\//, '').replace(/\/$/, '');
      if (c) network.push(c.toLowerCase());
    } else cosmetic.push(l);
  });
  return { network, cosmetic };
}

/* create(filterText) -> { shouldSkip(url), selectors } */
function create(filterText) {
  const custom = parseFilters(filterText);
  const exact = new Set(), complex = [], cache = new Map();
  for (const raw of [...SKIP_DOMAINS, ...custom.network]) {
    const rule = String(raw).trim().toLowerCase().replace(/^\|\|/, '').replace(/\^$/, '');
    if (!rule) continue;
    if (!rule.includes('/') && !rule.endsWith('.') && !/^https?:\/\//.test(rule) && rule.includes('.')) exact.add(rule);
    else complex.push(rule);
  }
  function shouldSkip(url) {
    if (!url) return false;
    if (cache.has(url)) return cache.get(url);
    let hit = false;
    try {
      const target = new URL(url);
      if (/^(https?|wss?):$/.test(target.protocol)) {
        let sub = target.hostname.toLowerCase();
        while (sub) {
          if (exact.has(sub)) { hit = true; break; }
          const dot = sub.indexOf('.');
          if (dot === -1) break;
          sub = sub.slice(dot + 1);
        }
        if (!hit) hit = complex.some(rule => matchesNetworkFilter(target, rule));
      }
    } catch (e) { hit = false; }
    if (cache.size >= 512) cache.clear();
    cache.set(url, hit);
    return hit;
  }
  return { shouldSkip, selectors: [...DEFAULT_BLOCKED_SELECTORS, ...custom.cosmetic] };
}

/* Cookie consent pop-ups from the common providers, including their dimming layers. */
const COOKIE_SELECTORS = [
  '#onetrust-consent-sdk', '#onetrust-banner-sdk', '.onetrust-pc-dark-filter', '.optanon-alert-box-wrapper',
  '#CybotCookiebotDialog', '#CybotCookiebotDialogBodyUnderlay', '#cookiebanner',
  '.qc-cmp2-container', '#didomi-host', '#usercentrics-root', '#usercentrics-cmp-ui',
  '#truste-consent-track', '.truste_box_overlay', '.truste_overlay',
  '.cky-consent-container', '.cky-overlay', '#cmplz-cookiebanner-container', '.cmplz-cookiebanner',
  '.osano-cm-window', '#termly-code-snippet-support', '#BorlabsCookieBox', '#iubenda-cs-banner',
  '.klaro .cookie-notice', '.klaro .cookie-modal', '.cc-window.cc-banner', '.cc-window.cc-floating',
  '.fc-consent-root', 'div[id^="sp_message_container_"]', '#cookie-law-info-bar', '#cookie-notice',
  '#cookie-banner', '.cookie-banner', '#cookie-consent', '.cookie-consent', '#gdpr-banner', '.gdpr-banner'
];

const api = { COOKIE_SELECTORS, create, parseFilters, matchesNetworkFilter, SKIP_DOMAINS, DEFAULT_BLOCKED_SELECTORS };
root.SealFilters = api;
})(self);
