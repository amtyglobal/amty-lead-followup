(() => {
  'use strict';

  /* =====================================================================
   * Supabase Client & Constants
   * ===================================================================== */
  const cfg = window.AMTY_CONFIG || {};
  if (!window.supabase || !cfg.supabaseUrl || !cfg.supabasePublishableKey) {
    document.body.innerHTML =
      '<div style="padding:40px;font-family:sans-serif;max-width:560px;margin:auto;">' +
      '<h2>Configuration missing</h2><p>Check that <code>config.js</code> is loaded and the Supabase CDN script is reachable.</p></div>';
    return;
  }

  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey);

  const STANDARD_STATUSES = [
    'Follow-Up Scheduled',
    'Demo / Trial Requested',
    'New Inquiry',
    'Visited',
    'Negotiation',
    'Closed - Won',
    'Closed - Lost',
    'Not Reachable',
    'Out of Station',
  ];

  const LOST_REASONS = [
    'Price / Budget Too High',
    'Bought from Competitor',
    'Not Interested / Dropped Plan',
    'No Response / Unreachable',
    'City / Delivery Distance',
    'Model Not Suitable',
    'Postponed Indefinitely',
    'Finance / EMI Rejected',
    'Other',
  ];

  const GOOGLE_REVIEW_URL =
    'https://www.google.com/search?sca_esv=251425ae7a258783&sxsrf=AKL5yDjN4_AiWSEZSap_lv4Iu5PrJFdteQ:1798888254224&q=amty+global+indore+reviews&si=AE1YtOqiKPb2pdLXAi8quZ9vbH4aVq_aX8-3H9iFBLpRNK95c8Wp691r973LSkjytWcT-ERQQx1z2YNb5qt2zdbXLyP2v-0OWwb40KCjDJbcAqDwov5q4EAwUeKPZeju0WHu2Hbl5ahUDpifMNDIlnhZWN9M2yKRVA%3D%3D&sa=X&sqi=2&ved=2ahUKEwj-pIj7xIKZAxUaTWwGHd2NNB4QyNoBKAB6BAgdEAA&ictx=1&biw=1024&bih=444&dpr=1.88#';

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH_FULL = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  const DEFAULT_SETTINGS = {
    id: 1,
    sender_name: 'AMTY Global Team',
    company_name: 'AMTY Global',
    showroom_info: 'AMTY Global Showroom, Indore',
    fallback_greeting: "Sir/Ma'am",
    country_code: '91',
    wa_mode: 'desktop',
    auto_mark_sent: true,
  };

  const VIEW_TITLES = {
    overdue: 'Overdue Follow-Ups',
    today: 'Due Today',
    tomorrow: 'Tomorrow',
    week: 'Next 7 Days',
    all: 'All Leads',
    sent: 'Messaged Today',
    sales: 'Sales & Customers',
    'sales-analytics': 'Sales Analysis',
    'leads-analytics': 'Leads Analysis',
    templates: 'WhatsApp Templates',
    health: 'Needs Cleanup',
    activity: 'Activity Log',
  };

  /* =====================================================================
   * State
   * ===================================================================== */
  const state = {
    user: null,
    leads: [],
    customers: [],
    customerItems: [], // { id, customer_id, model_name, quantity, unit_price, created_at }
    templates: [],
    sentLog: [],
    activity: [],
    settings: { ...DEFAULT_SETTINGS },

    activeView: 'today',
    search: '',
    filterStage: '',
    filterStatus: '',
    filterModel: '',
    filterSource: '',
    filterPriority: '',
    sortBy: 'date_asc',
    hideSentToday: false,

    // Customers filters (default to current month!)
    custSearch: '',
    custFilterYear: String(new Date().getFullYear()),
    custFilterMonth: String(new Date().getMonth() + 1).padStart(2, '0'),
    custFilterCity: '',
    custFilterModel: '',
    custSortBy: 'date_desc',

    // Analytics filters (default to current month!)
    salesPeriod: 'this_month',
    salesYear: String(new Date().getFullYear()),
    salesPersonFilter: '',
    leadsPeriod: 'this_month',
    lostReasonFilter: '',

    // In-memory canonical dictionaries (never mutate DB data)
    dicts: null,

    currentLeadId: null,
    queueIds: [],
    realtimeChannel: null,
    reloadTimer: null,
    hasPickedInitialView: false,
  };

  /* =====================================================================
   * Date, Currency & Formatting Helpers
   * ===================================================================== */
  function toIsoDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getTodayIso() {
    return toIsoDate(new Date());
  }

  function addDaysIso(iso, days) {
    const base = iso ? new Date(iso + 'T00:00:00') : new Date();
    base.setDate(base.getDate() + days);
    return toIsoDate(base);
  }

  function diffDaysFromToday(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const t = new Date(getTodayIso() + 'T00:00:00');
    const d = new Date(iso + 'T00:00:00');
    return Math.round((d - t) / 86400000);
  }

  function formatDisplayDate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }

  function formatDateTime(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatFriendlyToday() {
    return new Date().toLocaleDateString('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  function formatINR(num) {
    const n = Number(num) || 0;
    return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }

  function formatINRShort(num) {
    const n = Number(num) || 0;
    if (n >= 10000000) return '₹' + (n / 10000000).toFixed(2).replace(/\.00$/, '') + 'Cr';
    if (n >= 100000) return '₹' + (n / 100000).toFixed(1).replace(/\.0$/, '') + 'L';
    if (n >= 1000) return '₹' + (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return '₹' + Math.round(n);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function actorName() {
    return state.user?.email || 'team';
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  function setSyncState(status, text) {
    const dot = document.getElementById('syncDot');
    const label = document.getElementById('syncText');
    if (dot) dot.className = `sync-dot ${status}`;
    if (label) label.textContent = text;
  }

  /* =====================================================================
   * Case-Insensitive + Typo-Tolerant Canonical Normalization (In-Memory!)
   * Never modifies database rows — merges variants in filters & analytics.
   * ===================================================================== */
  const MODEL_ALIASES = {
    twister: 'Twister',
    twisiter: 'Twister',
    twistr: 'Twister',
    twistor: 'Twister',
    twistter: 'Twister',
    spacewalker: 'Space Walker',
    spacewalkr: 'Space Walker',
    r6pro: 'R6 Pro',
    r7pro: 'R7 Pro',
    r8pro: 'R8 Pro',
    r9pro: 'R9 Pro',
    r10pro: 'R10 Pro',
    q7pro: 'Q7 Pro',
    rx5: 'RX5',
    legmassager: 'Leg Massager',
    massagechair: 'Massage Chair',
  };

  const CITY_ALIASES = {
    indore: 'Indore',
    indor: 'Indore',
    ahemdabad: 'Ahmedabad',
    ahmedabad: 'Ahmedabad',
    ahmadabad: 'Ahmedabad',
    mandsour: 'Mandsaur',
    mandsaur: 'Mandsaur',
    chhatisgarh: 'Chhattisgarh',
    chhattisgarh: 'Chhattisgarh',
    chattisgarh: 'Chhattisgarh',
    cg: 'Chhattisgarh',
    murena: 'Morena',
    morena: 'Morena',
    singrouli: 'Singrauli',
    singrauli: 'Singrauli',
    raipurbaster: 'Raipur Bastar',
    raipurbastar: 'Raipur Bastar',
    baster: 'Bastar',
    bastar: 'Bastar',
    gujrat: 'Gujarat',
    gujarat: 'Gujarat',
    rajsthan: 'Rajasthan',
    rajasthan: 'Rajasthan',
    neemuch: 'Neemuch',
    nimuch: 'Neemuch',
    khargone: 'Khargone',
    khargon: 'Khargone',
    sehore: 'Sehore',
    sehor: 'Sehore',
    ujjain: 'Ujjain',
    bhopal: 'Bhopal',
    dewas: 'Dewas',
    gwalior: 'Gwalior',
    jabalpur: 'Jabalpur',
    ratlam: 'Ratlam',
    satna: 'Satna',
    khandwa: 'Khandwa',
    shajapur: 'Shajapur',
    badnagar: 'Badnagar',
    sanawad: 'Sanawad',
    mhow: 'Mhow',
    jaipur: 'Jaipur',
    kolkata: 'Kolkata',
    mandla: 'Mandla',
    umaria: 'Umaria',
    alirajpur: 'Alirajpur',
  };

  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length;
    const n = b.length;
    if (!m) return n;
    if (!n) return m;
    if (Math.abs(m - n) > 2) return 3;
    const dp = new Array(n + 1);
    for (let j = 0; j <= n; j++) dp[j] = j;
    for (let i = 1; i <= m; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= n; j++) {
        const tmp = dp[j];
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
        prev = tmp;
      }
    }
    return dp[n];
  }

  function baseTextKey(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');
  }

  function smartTitleCase(raw) {
    const s = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!s) return '';
    return s
      .toLowerCase()
      .split(' ')
      .map((w) => {
        if (!w) return '';
        if (/^[rqx]{1,2}\d+(pro)?$/i.test(w)) {
          return w.replace(/pro$/i, ' Pro').toUpperCase().replace(/\sPRO$/, ' Pro');
        }
        return w[0].toUpperCase() + w.slice(1);
      })
      .join(' ');
  }

  function buildCanonicalDictionary(rawValues, aliases = {}, allowFuzzy = true, fallbackLabel = '') {
    const rawFreq = {}; // baseKey -> { count, label, variants: {raw:count} }
    for (const val of rawValues) {
      const cleaned = String(val || '').trim().replace(/\s+/g, ' ');
      if (!cleaned) continue;
      let key = baseTextKey(cleaned);
      if (!key) continue;
      const aliasedLabel = aliases[key];
      if (aliasedLabel) {
        key = baseTextKey(aliasedLabel);
      }
      if (!rawFreq[key]) {
        rawFreq[key] = { count: 0, forcedLabel: aliasedLabel || null, variants: {} };
      }
      rawFreq[key].count += 1;
      if (aliasedLabel) rawFreq[key].forcedLabel = aliasedLabel;
      rawFreq[key].variants[cleaned] = (rawFreq[key].variants[cleaned] || 0) + 1;
    }

    // Sort by frequency desc (ties: shorter/cleaner first)
    const keysSorted = Object.keys(rawFreq).sort(
      (a, b) => rawFreq[b].count - rawFreq[a].count || a.length - b.length
    );

    const keyToCanonical = {};
    const canonicalLabels = {};
    const acceptedKeys = [];

    for (const k of keysSorted) {
      let target = k;
      // Fuzzy merge for typo variants (skip codes with digits so R8 Pro != R9 Pro!)
      if (allowFuzzy && k.length >= 5 && !/\d/.test(k)) {
        for (const canon of acceptedKeys) {
          if (canon.length < 5 || /\d/.test(canon)) continue;
          const dist = levenshtein(k, canon);
          const maxDist = Math.min(k.length, canon.length) >= 8 ? 2 : 1;
          if (dist <= maxDist) {
            target = canon;
            break;
          }
        }
      }
      if (target === k) {
        acceptedKeys.push(k);
        const info = rawFreq[k];
        if (info.forcedLabel) {
          canonicalLabels[k] = info.forcedLabel;
        } else {
          const bestVariant = Object.entries(info.variants).sort((a, b) => b[1] - a[1])[0][0];
          canonicalLabels[k] = smartTitleCase(bestVariant);
        }
      }
      keyToCanonical[k] = target;
    }

    const keyOf = (raw) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) return '';
      let k = baseTextKey(cleaned);
      if (!k) return '';
      if (aliases[k]) k = baseTextKey(aliases[k]);
      return keyToCanonical[k] || k;
    };

    const labelOf = (raw) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) return fallbackLabel;
      const ck = keyOf(cleaned);
      return canonicalLabels[ck] || aliases[ck] || smartTitleCase(cleaned);
    };

    const labelForKey = (ck) => {
      if (!ck) return fallbackLabel;
      return canonicalLabels[ck] || aliases[ck] || smartTitleCase(ck);
    };

    const allOptions = () =>
      acceptedKeys
        .map((k) => ({ key: k, label: canonicalLabels[k] }))
        .sort((a, b) => a.label.localeCompare(b.label));

    return { keyOf, labelOf, labelForKey, allOptions };
  }

  function rebuildCanonicalDictionaries() {
    const modelVals = [];
    for (const l of state.leads) {
      if (l.model) {
        String(l.model)
          .split(/[,/]+/)
          .forEach((p) => {
            const t = p.trim();
            if (t) modelVals.push(t);
          });
      }
    }
    for (const item of state.customerItems) {
      if (item.model_name) modelVals.push(item.model_name);
    }

    const cityVals = [
      ...state.leads.map((l) => l.city),
      ...state.customers.map((c) => c.city),
    ];
    const branchVals = [
      ...state.leads.map((l) => l.branch),
      ...state.customers.map((c) => c.branch),
    ];
    const salesVals = [
      ...state.leads.map((l) => l.sales_person),
      ...state.customers.map((c) => c.sales_person),
    ];
    const sourceVals = state.leads.map((l) => l.lead_source);
    const statusVals = state.leads.map((l) => l.status);

    state.dicts = {
      model: buildCanonicalDictionary(modelVals, MODEL_ALIASES, true, 'Unspecified'),
      city: buildCanonicalDictionary(cityVals, CITY_ALIASES, true, 'Unknown City'),
      branch: buildCanonicalDictionary(branchVals, CITY_ALIASES, true, 'Unassigned'),
      sales: buildCanonicalDictionary(salesVals, {}, true, 'Unassigned'),
      source: buildCanonicalDictionary(sourceVals, {}, true, 'Unspecified'),
      status: buildCanonicalDictionary(statusVals, {}, false, '(Blank)'),
    };
  }

  function titleCaseCity(city) {
    if (state.dicts?.city) return state.dicts.city.labelOf(city);
    const s = String(city || '').trim();
    if (!s) return 'Unknown City';
    return smartTitleCase(s);
  }

  function canonicalModelLabel(raw) {
    if (state.dicts?.model) return state.dicts.model.labelOf(raw);
    return smartTitleCase(raw) || 'Unspecified';
  }

  function populateDatalists() {
    if (!state.dicts) return;
    const fill = (id, opts) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.innerHTML = opts.map((o) => `<option value="${esc(o.label)}"></option>`).join('');
    };
    fill('dlModels', state.dicts.model.allOptions());
    fill('dlCities', state.dicts.city.allOptions());
    fill('dlBranches', state.dicts.branch.allOptions());
    fill('dlSalesPersons', state.dicts.sales.allOptions());
    fill('dlSources', state.dicts.source.allOptions());
  }

  /* =====================================================================
   * Sticky Offset Calculation & Top Synced Horizontal Scrollbars
   * ===================================================================== */
  function updateStickyOffsets() {
    const topbar = document.querySelector('.topbar');
    if (topbar) {
      document.documentElement.style.setProperty('--topbar-h', `${Math.ceil(topbar.getBoundingClientRect().height)}px`);
    }
    const activeSec = document.querySelector('.view-section.active .section-header');
    if (activeSec) {
      document.documentElement.style.setProperty(
        '--section-header-h',
        `${Math.ceil(activeSec.getBoundingClientRect().height)}px`
      );
    }
  }

  function syncTopScrollbars() {
    document.querySelectorAll('.table-wrap').forEach((wrap) => {
      let topBar = wrap.previousElementSibling;
      if (!topBar || !topBar.classList.contains('top-scrollbar-wrap')) {
        topBar = document.createElement('div');
        topBar.className = 'top-scrollbar-wrap';
        const inner = document.createElement('div');
        inner.className = 'top-scrollbar-inner';
        topBar.appendChild(inner);
        wrap.parentNode.insertBefore(topBar, wrap);

        let syncing = false;
        topBar.addEventListener('scroll', () => {
          if (syncing) return;
          syncing = true;
          wrap.scrollLeft = topBar.scrollLeft;
          syncing = false;
        });
        wrap.addEventListener('scroll', () => {
          if (syncing) return;
          syncing = true;
          topBar.scrollLeft = wrap.scrollLeft;
          syncing = false;
        });
      }
      const inner = topBar.firstElementChild;
      const needsScroll = wrap.scrollWidth > wrap.clientWidth + 2;
      topBar.style.display = needsScroll ? 'block' : 'none';
      if (needsScroll) {
        inner.style.width = `${wrap.scrollWidth}px`;
        topBar.scrollLeft = wrap.scrollLeft;
      }
    });
  }

  /* =====================================================================
   * Supabase Data Layer (read-only until user approves/saves!)
   * ===================================================================== */
  async function loadAllData(showToastAfter = false) {
    if (!state.user) return;
    setSyncState('syncing', 'Syncing…');
    try {
      const [leadsRes, custRes, itemsRes, tplRes, sentRes, actRes, setRes] = await Promise.all([
        sb.from('leads').select('*').order('next_follow_up_date', { ascending: true, nullsFirst: false }),
        sb.from('customers').select('*').order('sale_date', { ascending: false }),
        sb.from('customer_items').select('*').order('created_at', { ascending: true }),
        sb.from('wa_templates').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
        sb.from('wa_sent_log').select('*').order('sent_at', { ascending: false }).limit(2000),
        sb.from('lead_activity').select('*').order('created_at', { ascending: false }).limit(250),
        sb.from('app_settings').select('*').eq('id', 1).maybeSingle(),
      ]);

      if (leadsRes.error) throw leadsRes.error;
      if (custRes.error) throw custRes.error;
      if (itemsRes.error) throw itemsRes.error;
      if (tplRes.error) throw tplRes.error;
      if (sentRes.error) throw sentRes.error;
      if (actRes.error) throw actRes.error;
      if (setRes.error) throw setRes.error;

      state.leads = leadsRes.data || [];
      state.customers = custRes.data || [];
      state.customerItems = itemsRes.data || [];
      state.templates = tplRes.data || [];
      state.sentLog = sentRes.data || [];
      state.activity = actRes.data || [];
      if (setRes.data) {
        state.settings = { ...DEFAULT_SETTINGS, ...setRes.data };
      }

      if (!state.hasPickedInitialView) {
        state.hasPickedInitialView = true;
        const hashView = window.location.hash.replace(/^#/, '');
        if (hashView && VIEW_TITLES[hashView]) {
          state.activeView = hashView;
        } else {
          const overdue = getViewLeads(state.leads, 'overdue').length;
          const today = getViewLeads(state.leads, 'today').length;
          state.activeView = overdue > 0 ? 'overdue' : today > 0 ? 'today' : 'tomorrow';
          history.replaceState(null, '', '#' + state.activeView);
        }
      }

      setSyncState('online', `Live • ${state.leads.length} leads`);
    } catch (err) {
      setSyncState('offline', 'Sync error');
      showToast('Failed to load cloud data: ' + err.message, 'error');
      return;
    }

    try {
      renderAll();
      if (showToastAfter) showToast('Synced with cloud!', 'success');
    } catch (uiErr) {
      console.error('UI render error:', uiErr);
      showToast('UI mismatch — upload updated index.html, styles.css & app.js, then press Ctrl+Shift+R.', 'error');
    }
  }

  function scheduleReload() {
    clearTimeout(state.reloadTimer);
    state.reloadTimer = setTimeout(() => loadAllData(false), 350);
  }

  function startRealtime() {
    if (state.realtimeChannel) sb.removeChannel(state.realtimeChannel);
    state.realtimeChannel = sb
      .channel('amty-live-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wa_templates' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wa_sent_log' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lead_activity' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, scheduleReload)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setSyncState('online', `Live • ${state.leads.length} leads`);
      });
  }

  function stopRealtime() {
    if (state.realtimeChannel) {
      sb.removeChannel(state.realtimeChannel);
      state.realtimeChannel = null;
    }
  }

  async function logActivity(leadId, leadName, action, summary, changes = {}) {
    const { error } = await sb.from('lead_activity').insert({
      lead_id: leadId || null,
      lead_name: leadName || '',
      action,
      summary,
      changes,
      actor: actorName(),
    });
    if (error) console.warn('Activity log insert failed:', error.message);
  }

  async function logCleanupAudit(action, beforeSnapshot, afterSnapshot) {
    const { error } = await sb.from('cleanup_audit_log').insert({
      action,
      before_snapshot: beforeSnapshot || {},
      after_snapshot: afterSnapshot || {},
    });
    if (error) console.warn('Cleanup audit log insert failed:', error.message);
  }

  /* =====================================================================
   * Lead Helpers, Lifecycle & Quality Checks
   * ===================================================================== */
  function cleanDigits(phone) {
    return String(phone || '').replace(/\D+/g, '');
  }

  function normalizePhone10(phone) {
    const d = cleanDigits(phone);
    const cc = cleanDigits(state.settings.country_code || '91') || '91';
    if (d.length === 12 && d.startsWith(cc)) return d.slice(cc.length);
    return d;
  }

  function isValidPhone(phone) {
    const d = cleanDigits(phone);
    const cc = cleanDigits(state.settings.country_code || '91') || '91';
    if (d.length === 10) return true;
    if (d.length === 12 && d.startsWith(cc)) return true;
    return false;
  }

  function getFullWaPhone(phone) {
    const d = cleanDigits(phone);
    const cc = cleanDigits(state.settings.country_code || '91') || '91';
    if (d.length === 10) return cc + d;
    if (d.length === 12 && d.startsWith(cc)) return d;
    return d;
  }

  function getEffectiveStage(lead) {
    const st = (lead.lifecycle_stage || '').toLowerCase();
    const statusLow = (lead.status || '').trim().toLowerCase();
    if (st === 'won' || statusLow === 'closed - won' || statusLow === 'closed won') return 'won';
    if (st === 'lost' || statusLow === 'closed - lost' || statusLow === 'closed lost') return 'lost';
    if (st === 'archived') return 'archived';
    return 'active';
  }

  function isActiveLead(lead) {
    return getEffectiveStage(lead) === 'active';
  }

  function getCustomerForLead(leadId) {
    return state.customers.find((c) => c.lead_id === leadId) || null;
  }

  function getItemsForCustomer(customerId) {
    return state.customerItems.filter((i) => i.customer_id === customerId);
  }

  function isPlaceholderName(name) {
    const s = String(name || '').trim();
    return !s || /^(xyz|xy|test|na|n\/a|none|-+)(\s+v)?$/i.test(s);
  }

  function getGreetingName(name) {
    if (isPlaceholderName(name)) return state.settings.fallback_greeting || "Sir/Ma'am";
    return String(name)
      .trim()
      .split(/\s+/)
      .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
      .join(' ');
  }

  function formatModelName(raw) {
    const s = String(raw || '').trim();
    if (!s) return 'massage chair';
    return s
      .split(/[,/]+/)
      .map((part) => {
        const p = part.trim();
        if (!p) return '';
        if (state.dicts?.model) return state.dicts.model.labelOf(p);
        const k = baseTextKey(p);
        if (MODEL_ALIASES[k]) return MODEL_ALIASES[k];
        return smartTitleCase(p);
      })
      .filter(Boolean)
      .join(' / ');
  }

  function splitModelsRaw(raw) {
    const parts = String(raw || '')
      .split(/[,/]+/)
      .map((p) => {
        const t = p.trim();
        if (!t) return '';
        return state.dicts?.model ? state.dicts.model.labelOf(t) : formatModelName(t);
      })
      .filter((p) => p && p !== 'massage chair' && p !== 'Unspecified');
    return parts.length > 0 ? parts : [''];
  }

  function isStandardStatus(status) {
    if (!status) return false;
    return STANDARD_STATUSES.some((s) => s.toLowerCase() === status.trim().toLowerCase());
  }

  function suggestStandardStatus(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return 'Follow-Up Scheduled';
    if (s.includes('demo') || s.includes('trial')) return 'Demo / Trial Requested';
    if (s.includes('visit')) return 'Visited';
    if (s.includes('follow')) return 'Follow-Up Scheduled';
    if (s.includes('new') || s.includes('inquir')) return 'New Inquiry';
    if (s.includes('out of') || s.includes('station')) return 'Out of Station';
    if (s.includes('reach') || s.includes('no ans') || s.includes('busy')) return 'Not Reachable';
    if (s.includes('negot')) return 'Negotiation';
    if (s.includes('won') || s.includes('sold')) return 'Closed - Won';
    if (s.includes('lost')) return 'Closed - Lost';
    return 'Follow-Up Scheduled';
  }

  function suggestDateFixes(iso) {
    const suggestions = [];
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return suggestions;
    const [y, m, d] = iso.split('-').map(Number);
    const todayYear = new Date().getFullYear();

    // Year typo (e.g. 2027 when month is Dec and logged recently)
    if (y > todayYear) {
      const prevYear = `${y - 1}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      suggestions.push({ label: `Fix year typo → ${formatDisplayDate(prevYear)}`, value: prevYear });
    }
    // DD/MM <-> MM/DD swap (valid only when day <= 12 and day != month)
    if (d <= 12 && d !== m) {
      const swappedYear = y > todayYear && d >= new Date().getMonth() + 1 ? y : y;
      const swapped = `${swappedYear}-${String(d).padStart(2, '0')}-${String(m).padStart(2, '0')}`;
      suggestions.push({ label: `Swap DD/MM → ${formatDisplayDate(swapped)}`, value: swapped });
    }
    suggestions.push({ label: `Tomorrow (${formatDisplayDate(addDaysIso(getTodayIso(), 1))})`, value: addDaysIso(getTodayIso(), 1) });
    suggestions.push({ label: `Next Week (${formatDisplayDate(addDaysIso(getTodayIso(), 7))})`, value: addDaysIso(getTodayIso(), 7) });
    return suggestions;
  }

  function inferTags(lead) {
    const tags = [];
    const text = `${lead.status || ''} ${lead.notes || ''}`.toLowerCase();
    if (/demo|trial|visit|aate|aayenge|aaunga|aata/.test(text)) tags.push('Demo / Visit');
    if (/salon|commercial|railway|shop|office|business|clinic|hospital|mall|gym/.test(text)) tags.push('Commercial / Salon');
    if (/\b[2-9]\s*(chair|chairs|pc|pcs)\b|3,4|2,3|bulk/.test(text)) tags.push('Multi-Chair');
    if (/call\s*back|evening|remind|call\b/.test(text)) tags.push('Callback');
    if (/family|personal|home|sister|father|mother|parents|wife/.test(text)) tags.push('Family');
    return tags;
  }

  function priorityScore(lead) {
    const tags = inferTags(lead);
    let score = 0;
    const d = diffDaysFromToday(lead.next_follow_up_date);
    if (d !== null && d < 0) score += 40;
    else if (d === 0) score += 30;
    if (tags.includes('Multi-Chair')) score += 25;
    if (tags.includes('Demo / Visit')) score += 20;
    if (tags.includes('Commercial / Salon')) score += 15;
    if (tags.includes('Callback')) score += 10;
    return score;
  }

  function computePhoneCounts(leads) {
    const counts = {};
    for (const l of leads) {
      const d = normalizePhone10(l.phone);
      if (!d) continue;
      counts[d] = (counts[d] || 0) + 1;
    }
    return counts;
  }

  function getLeadIssues(lead, phoneCounts) {
    const issues = [];
    const digits = normalizePhone10(lead.phone);
    if (digits && phoneCounts[digits] > 1) {
      issues.push({ key: 'duplicate', label: `Duplicate # (${phoneCounts[digits]}x)`, severity: 'error' });
    }
    if (!isValidPhone(lead.phone)) {
      issues.push({ key: 'invalid_phone', label: `Invalid # (${cleanDigits(lead.phone).length} digits)`, severity: 'error' });
    }
    if (isPlaceholderName(lead.name)) {
      issues.push({ key: 'placeholder', label: 'Placeholder name', severity: 'warn' });
    }
    if (!lead.status || !lead.status.trim()) {
      issues.push({ key: 'blank_status', label: 'Blank status', severity: 'warn' });
    } else if (!isStandardStatus(lead.status)) {
      issues.push({ key: 'nonstd_status', label: `Non-std status: ${lead.status}`, severity: 'warn' });
    }
    if (isActiveLead(lead)) {
      const diff = diffDaysFromToday(lead.next_follow_up_date);
      if (diff !== null && diff > 40) {
        issues.push({ key: 'far_date', label: `Far-out date (${formatDisplayDate(lead.next_follow_up_date)})`, severity: 'warn' });
      }
      if (!lead.next_follow_up_date) {
        issues.push({ key: 'blank_date', label: 'No follow-up date', severity: 'warn' });
      }
    }
    return issues;
  }

  function getSentForLead(leadId) {
    return state.sentLog.filter((e) => e.lead_id === leadId);
  }

  function getSentTodayForLead(leadId) {
    const today = getTodayIso();
    return state.sentLog.filter((e) => e.lead_id === leadId && toIsoDate(new Date(e.sent_at)) === today);
  }

  function isSentToday(leadId) {
    return getSentTodayForLead(leadId).length > 0;
  }

  /* =====================================================================
   * Template Rendering & WhatsApp URL
   * ===================================================================== */
  function renderTemplate(body, lead) {
    const s = state.settings;
    const vars = {
      name: getGreetingName(lead.name),
      model: formatModelName(lead.model),
      city: lead.city || 'your city',
      notes: lead.notes || '',
      date: formatDisplayDate(lead.next_follow_up_date),
      sender: s.sender_name || 'AMTY Global Team',
      company: s.company_name || 'AMTY Global',
      showroom: s.showroom_info || 'AMTY Global Showroom',
    };
    return String(body || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) =>
      vars[k] !== undefined ? vars[k] : `{{${k}}}`
    );
  }

  function suggestTemplateId(lead) {
    const ids = new Set(state.templates.map((t) => t.id));
    const tags = inferTags(lead);
    const diff = diffDaysFromToday(lead.next_follow_up_date);
    const statusLow = (lead.status || '').toLowerCase();

    if (statusLow.includes('visited') && ids.has('tpl_post_visit')) return 'tpl_post_visit';
    if (diff !== null && diff < 0 && ids.has('tpl_missed')) return 'tpl_missed';
    if (tags.includes('Demo / Visit') && ids.has('tpl_demo_visit')) return 'tpl_demo_visit';
    if ((tags.includes('Multi-Chair') || tags.includes('Commercial / Salon')) && ids.has('tpl_commercial')) {
      return 'tpl_commercial';
    }
    if (tags.includes('Callback') && ids.has('tpl_callback')) return 'tpl_callback';
    if (ids.has('tpl_followup_hinglish')) return 'tpl_followup_hinglish';
    return state.templates[0]?.id || '';
  }

  function buildWaUrl(phone, message, mode) {
    const full = getFullWaPhone(phone);
    const enc = encodeURIComponent(message || '');
    return mode === 'desktop'
      ? `whatsapp://send?phone=${full}&text=${enc}`
      : `https://wa.me/${full}?text=${enc}`;
  }

  function openWaLink(url, mode) {
    const a = document.createElement('a');
    a.href = url;
    if (mode === 'web') {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  /* =====================================================================
   * Filtering & Sorting (Follow-up queues exclude Won / Lost!)
   * ===================================================================== */
  function getViewLeads(leads, viewName) {
    const today = getTodayIso();
    const tomorrow = addDaysIso(today, 1);
    const weekEnd = addDaysIso(today, 7);

    switch (viewName) {
      case 'overdue':
        return leads.filter((l) => isActiveLead(l) && l.next_follow_up_date && l.next_follow_up_date < today);
      case 'today':
        return leads.filter((l) => isActiveLead(l) && l.next_follow_up_date === today);
      case 'tomorrow':
        return leads.filter((l) => isActiveLead(l) && l.next_follow_up_date === tomorrow);
      case 'week':
        return leads.filter(
          (l) => isActiveLead(l) && l.next_follow_up_date && l.next_follow_up_date >= today && l.next_follow_up_date <= weekEnd
        );
      case 'sent':
        return leads.filter((l) => isSentToday(l.id));
      case 'all':
      default:
        return leads.slice();
    }
  }

  function applyFilters(leads) {
    const q = state.search.trim().toLowerCase();
    const list = leads.filter((l) => {
      if (state.hideSentToday && isSentToday(l.id)) return false;
      if (state.activeView === 'all' && state.filterStage && getEffectiveStage(l) !== state.filterStage) {
        return false;
      }
      if (state.filterStatus) {
        if (state.filterStatus === '__BLANK__') {
          if (l.status && l.status.trim()) return false;
        } else if (state.dicts.status.keyOf(l.status) !== state.filterStatus) {
          return false;
        }
      }
      if (state.filterModel) {
        const leadModelKeys = String(l.model || '')
          .split(/[,/]+/)
          .map((m) => state.dicts.model.keyOf(m))
          .filter(Boolean);
        if (!leadModelKeys.includes(state.filterModel)) return false;
      }
      if (state.filterSource) {
        if (state.filterSource === '__BLANK__') {
          if (l.lead_source && l.lead_source.trim()) return false;
        } else if (state.dicts.source.keyOf(l.lead_source) !== state.filterSource) {
          return false;
        }
      }
      if (state.filterPriority && !inferTags(l).includes(state.filterPriority)) {
        return false;
      }
      if (q) {
        const hay = `${l.name} ${l.phone} ${l.city} ${l.model} ${l.status} ${l.notes} ${l.lost_reason || ''} ${l.branch} ${l.sales_person} ${l.legacy_row_number || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      // Bury Closed - Lost (and archived) leads at the very bottom in All Leads
      const rank = (l) => {
        const st = getEffectiveStage(l);
        if (st === 'lost') return 2;
        if (st === 'archived') return 3;
        return 0;
      };
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;

      switch (state.sortBy) {
        case 'date_desc':
          return (b.next_follow_up_date || '').localeCompare(a.next_follow_up_date || '');
        case 'priority':
          return (
            priorityScore(b) - priorityScore(a) ||
            (a.next_follow_up_date || '9999').localeCompare(b.next_follow_up_date || '9999')
          );
        case 'name':
          return (a.name || '').localeCompare(b.name || '');
        case 'updated':
          return (b.updated_at || '').localeCompare(a.updated_at || '');
        case 'date_asc':
        default:
          return (
            (a.next_follow_up_date || '9999').localeCompare(b.next_follow_up_date || '9999') ||
            priorityScore(b) - priorityScore(a)
          );
      }
    });
    return list;
  }

  /* =====================================================================
   * Rendering Core
   * ===================================================================== */
  function statusClass(status) {
    const s = (status || '').trim().toLowerCase();
    if (!s) return 'status-blank';
    if (s.includes('won')) return 'status-won';
    if (s.includes('lost')) return 'status-lost';
    if (s.includes('demo') || s.includes('trial')) return 'status-demo';
    if (s.includes('visited')) return 'status-visited';
    if (s.includes('new inquiry')) return 'status-new';
    if (s.includes('follow-up scheduled')) return 'status-scheduled';
    return 'status-other';
  }

  function relDateBadge(lead) {
    const stage = getEffectiveStage(lead);
    if (stage === 'won') return '<span class="stage-pill stage-won">&#10003; Customer</span>';
    if (stage === 'lost') return '<span class="stage-pill stage-lost">Lost</span>';
    const diff = diffDaysFromToday(lead.next_follow_up_date);
    if (diff === null) return '<span class="date-rel rel-suspect">No date</span>';
    if (diff < 0) return `<span class="date-rel rel-overdue">${Math.abs(diff)}d overdue</span>`;
    if (diff === 0) return '<span class="date-rel rel-today">Today</span>';
    if (diff === 1) return '<span class="date-rel rel-tomorrow">Tomorrow</span>';
    if (diff > 40) return `<span class="date-rel rel-suspect">In ${diff}d (check!)</span>`;
    return `<span class="date-rel rel-upcoming">In ${diff}d</span>`;
  }

  function updateModeToggle() {
    const isDesktop = state.settings.wa_mode === 'desktop';
    document.getElementById('modeDesktopBtn').classList.toggle('active', isDesktop);
    document.getElementById('modeWebBtn').classList.toggle('active', !isDesktop);
    document.getElementById('waTargetLabel').textContent = isDesktop
      ? 'Opens in WhatsApp Desktop app (whatsapp://)'
      : 'Opens in WhatsApp Web / wa.me link';
    document.getElementById('sendWaAltBtn').textContent = isDesktop ? 'Open in Web' : 'Open in Desktop';
  }

  function populateFilterDropdowns() {
    const hasBlankStatus = state.leads.some((l) => !l.status || !l.status.trim());
    const hasBlankSource = state.leads.some((l) => !l.lead_source || !l.lead_source.trim());

    const statusEl = document.getElementById('filterStatus');
    const prevStatus = state.filterStatus;
    statusEl.innerHTML =
      '<option value="">All Statuses</option>' +
      state.dicts.status.allOptions().map((o) => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join('') +
      (hasBlankStatus ? '<option value="__BLANK__">(Blank Status)</option>' : '');
    if ([...statusEl.options].some((o) => o.value === prevStatus)) statusEl.value = prevStatus;

    const modelEl = document.getElementById('filterModel');
    const prevModel = state.filterModel;
    modelEl.innerHTML =
      '<option value="">All Models</option>' +
      state.dicts.model.allOptions().map((o) => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join('');
    if ([...modelEl.options].some((o) => o.value === prevModel)) modelEl.value = prevModel;

    const sourceEl = document.getElementById('filterSource');
    const prevSource = state.filterSource;
    sourceEl.innerHTML =
      '<option value="">All Sources</option>' +
      state.dicts.source.allOptions().map((o) => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join('') +
      (hasBlankSource ? '<option value="__BLANK__">(Blank Source)</option>' : '');
    if ([...sourceEl.options].some((o) => o.value === prevSource)) sourceEl.value = prevSource;
  }

  function renderAll() {
    rebuildCanonicalDictionaries();
    populateDatalists();
    const phoneCounts = computePhoneCounts(state.leads);
    const overdueCount = getViewLeads(state.leads, 'overdue').length;
    const todayCount = getViewLeads(state.leads, 'today').length;
    const tomorrowCount = getViewLeads(state.leads, 'tomorrow').length;
    const weekCount = getViewLeads(state.leads, 'week').length;
    const sentCount = getViewLeads(state.leads, 'sent').length;
    const lostCount = state.leads.filter((l) => getEffectiveStage(l) === 'lost').length;
    const healthCount = state.leads.filter((l) => getLeadIssues(l, phoneCounts).length > 0).length;

    const thisMonthPrefix = getTodayIso().slice(0, 7);
    const monthCustomers = state.customers.filter((c) => (c.sale_date || '').startsWith(thisMonthPrefix));
    const monthRevenue = monthCustomers.reduce((acc, c) => acc + Number(c.total_amount || 0), 0);
    const totalRevenueAll = state.customers.reduce((acc, c) => acc + Number(c.total_amount || 0), 0);

    setText('count-overdue', overdueCount);
    setText('count-today', todayCount);
    setText('count-tomorrow', tomorrowCount);
    setText('count-week', weekCount);
    setText('count-all', state.leads.length);
    setText('count-sent', sentCount);
    setText('count-customers', state.customers.length);
    setText('count-lost', lostCount);
    setText('count-templates', state.templates.length);
    setText('count-health', healthCount);
    setText('count-activity', state.activity.length);

    setText('kpi-overdue', overdueCount);
    setText('kpi-today', todayCount);
    setText('kpi-tomorrow', tomorrowCount);
    setText('kpi-sent', sentCount);
    setText('kpi-customers', monthCustomers.length);
    setText('kpi-month-sale', `${formatINRShort(monthRevenue)} this mo · ${formatINRShort(totalRevenueAll)} total`);

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.activeView);
    });
    setText('pageTitle', VIEW_TITLES[state.activeView] || 'Leads');
    setText('todayDateLabel', formatFriendlyToday());
    setText('signedInUser', actorName());

    updateModeToggle();

    const isLeadView = ['overdue', 'today', 'tomorrow', 'week', 'all', 'sent'].includes(state.activeView);
    const toggleView = (id, show) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('active', show);
    };
    toggleView('view-leads', isLeadView);
    toggleView('view-sales', state.activeView === 'sales');
    toggleView('view-sales-analytics', state.activeView === 'sales-analytics');
    toggleView('view-leads-analytics', state.activeView === 'leads-analytics');
    toggleView('view-templates', state.activeView === 'templates');
    toggleView('view-health', state.activeView === 'health');
    toggleView('view-activity', state.activeView === 'activity');

    const stageEl = document.getElementById('filterStage');
    if (stageEl) stageEl.hidden = state.activeView !== 'all';

    // Guard if an outdated cached index.html is open in the browser
    if (!document.getElementById('view-sales') || !document.getElementById('count-customers')) {
      showToast('Updated index.html not loaded yet — upload all 3 files & press Ctrl+Shift+R.', 'error');
    }

    if (isLeadView) {
      populateFilterDropdowns();
      renderLeadsTable(phoneCounts);
    } else if (state.activeView === 'sales') {
      renderSalesCustomersView();
    } else if (state.activeView === 'sales-analytics') {
      renderSalesAnalyticsView();
    } else if (state.activeView === 'leads-analytics') {
      renderLeadsAnalyticsView();
    } else if (state.activeView === 'templates') {
      renderTemplatesView();
    } else if (state.activeView === 'health') {
      renderHealthView(phoneCounts);
    } else if (state.activeView === 'activity') {
      renderActivityView();
    }

    requestAnimationFrame(() => {
      updateStickyOffsets();
      syncTopScrollbars();
    });
  }

  /* =====================================================================
   * Leads Table
   * ===================================================================== */
  function renderLeadsTable(phoneCounts) {
    const viewLeads = getViewLeads(state.leads, state.activeView);
    const filtered = applyFilters(viewLeads);
    const tbody = document.getElementById('leadsTableBody');
    const emptyEl = document.getElementById('leadsEmptyState');

    const hasFilters =
      state.search ||
      state.filterStage ||
      state.filterStatus ||
      state.filterModel ||
      state.filterSource ||
      state.filterPriority ||
      state.hideSentToday;
    document.getElementById('resetFiltersBtn').hidden = !hasFilters;
    document.getElementById('searchClearBtn').hidden = !state.search;

    document.getElementById('tableCountLabel').textContent =
      `Showing ${filtered.length} of ${viewLeads.length} lead${viewLeads.length === 1 ? '' : 's'}`;
    document.getElementById('startQueueBtn').disabled = filtered.length === 0;

    if (filtered.length === 0) {
      tbody.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    tbody.innerHTML = filtered
      .map((lead) => {
        const sent = isSentToday(lead.id);
        const stage = getEffectiveStage(lead);
        const issues = getLeadIssues(lead, phoneCounts);
        const tags = inferTags(lead);
        const phoneValid = isValidPhone(lead.phone);

        const issueBadges = issues
          .filter((i) => i.key === 'duplicate' || i.key === 'invalid_phone' || i.key === 'placeholder')
          .map(
            (i) =>
              `<span class="issue-pill ${i.severity === 'error' ? 'issue-error' : ''}">${esc(i.label)}</span>`
          )
          .join('');

        const tagBadges = [
          stage === 'lost' && lead.lost_reason ? `<span class="issue-pill issue-error">Reason: ${esc(lead.lost_reason)}</span>` : '',
          sent ? '<span class="tag-pill tag-sent">&#10003; Messaged today</span>' : '',
          ...tags.map((t) => {
            const cls =
              t === 'Demo / Visit'
                ? 'tag-demo'
                : t === 'Commercial / Salon'
                ? 'tag-comm'
                : t === 'Multi-Chair'
                ? 'tag-multi'
                : '';
            return `<span class="tag-pill ${cls}">${esc(t)}</span>`;
          }),
        ]
          .filter(Boolean)
          .join('');

        const metaParts = [];
        if (lead.legacy_row_number) metaParts.push(`#${lead.legacy_row_number}`);
        if (lead.lead_source) metaParts.push(lead.lead_source);

        return `
          <tr class="${sent ? 'row-sent' : ''}" data-id="${esc(lead.id)}">
            <td data-label="Lead">
              <div class="lead-name">${esc(lead.name || '(No Name)')}</div>
              <div class="lead-sub">${esc(metaParts.join(' · ') || 'Cloud lead')}</div>
              ${issueBadges ? `<div class="tag-row">${issueBadges}</div>` : ''}
            </td>
            <td data-label="Phone" class="phone-cell ${phoneValid ? '' : 'phone-invalid'}">${esc(lead.phone || '—')}</td>
            <td data-label="City / Model">
              <div>${lead.city ? esc(titleCaseCity(lead.city)) : '—'}</div>
              ${lead.model ? `<span class="model-pill">${esc(formatModelName(lead.model))}</span>` : ''}
            </td>
            <td data-label="Follow-Up">
              <div class="date-main">${formatDisplayDate(lead.next_follow_up_date)}</div>
              ${relDateBadge(lead)}
            </td>
            <td data-label="Status">
              <span class="status-pill ${statusClass(lead.status)}">${esc(lead.status || 'Blank')}</span>
            </td>
            <td data-label="Notes">
              <div class="notes-text">${esc(lead.notes || '—')}</div>
              ${tagBadges ? `<div class="tag-row">${tagBadges}</div>` : ''}
            </td>
            <td class="col-actions">
              <div class="row-actions">
                <button class="btn btn-whatsapp btn-xs" data-action="wa" data-id="${esc(lead.id)}">WhatsApp</button>
                <button class="btn btn-secondary btn-xs" data-action="open" data-id="${esc(lead.id)}">Edit</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  /* =====================================================================
   * Needs Cleanup — Issue-Specific Approval-First Fix Modals!
   * ===================================================================== */
  function renderHealthView(phoneCounts) {
    const dupGroupsMap = {};
    for (const l of state.leads) {
      const key = normalizePhone10(l.phone);
      if (!key) continue;
      if (!dupGroupsMap[key]) dupGroupsMap[key] = [];
      dupGroupsMap[key].push(l);
    }
    const dupGroups = Object.entries(dupGroupsMap).filter(([, list]) => list.length > 1);

    const invalidPhones = state.leads.filter((l) => !isValidPhone(l.phone));
    const farDates = state.leads.filter((l) => {
      if (!isActiveLead(l)) return false;
      const d = diffDaysFromToday(l.next_follow_up_date);
      return d !== null && d > 40;
    });
    const blankStatuses = state.leads.filter((l) => !l.status || !l.status.trim());
    const nonStdStatuses = state.leads.filter(
      (l) => l.status && l.status.trim() && !isStandardStatus(l.status)
    );
    const placeholders = state.leads.filter((l) => isPlaceholderName(l.name));

    const cards = [
      {
        title: 'Duplicate Phone Numbers',
        desc: 'Click Fix to compare side-by-side & approve which entry to keep or delete',
        count: dupGroups.length,
        body:
          dupGroups.length === 0
            ? '<div class="health-item" style="cursor:default;color:#067647;">&#10003; No duplicate phone numbers!</div>'
            : dupGroups
                .map(
                  ([phone, list]) => `
                <div class="health-item" data-fix-type="duplicate" data-fix-phone="${esc(phone)}">
                  <div>
                    <strong>${esc(phone)}</strong>
                    <span class="issue-pill issue-error">${list.length} entries</span>
                    <div style="font-size:11.5px;color:#667085;">${list
                      .map((l) => `${esc(l.name || '(Blank)')} [${esc(l.status || 'Blank')}]`)
                      .join(' vs ')}</div>
                  </div>
                  <button class="btn btn-primary btn-xs">Fix</button>
                </div>`
                )
                .join(''),
      },
      {
        title: 'Invalid Phone Numbers (≠ 10 digits)',
        desc: 'Shows only the wrong number and asks you for the correct one',
        count: invalidPhones.length,
        body: renderSimpleHealthItems(
          invalidPhones,
          'invalid_phone',
          (l) => `Current: ${l.phone || '(empty)'} (${cleanDigits(l.phone).length} digits)`
        ),
      },
      {
        title: 'Suspicious / Far-Out Dates (> 40 days)',
        desc: 'Approve year typo fix, DD/MM swap, or new follow-up date',
        count: farDates.length,
        body: renderSimpleHealthItems(
          farDates,
          'far_date',
          (l) => `${formatDisplayDate(l.next_follow_up_date)} • Logged: ${l.logged_at || '—'}`
        ),
      },
      {
        title: 'Blank Follow-Up Status',
        desc: 'Pick a standard status for this lead',
        count: blankStatuses.length,
        body: renderSimpleHealthItems(
          blankStatuses,
          'blank_status',
          (l) => `${l.phone} • ${formatDisplayDate(l.next_follow_up_date)} • ${l.notes || 'No notes'}`
        ),
      },
      {
        title: 'Non-Standard Status Labels',
        desc: 'Approve suggested standard label',
        count: nonStdStatuses.length,
        body: renderSimpleHealthItems(
          nonStdStatuses,
          'nonstd_status',
          (l) => `"${l.status}" → Suggest: "${suggestStandardStatus(l.status)}"`
        ),
      },
      {
        title: 'Placeholder Names ("xyz")',
        desc: 'Enter the customer\'s real name only',
        count: placeholders.length,
        body: renderSimpleHealthItems(
          placeholders,
          'placeholder',
          (l) => `${l.phone} • ${l.city || '—'} • ${l.notes || '—'}`
        ),
      },
    ];

    document.getElementById('healthGrid').innerHTML = cards
      .map(
        (c) => `
        <div class="health-card">
          <div class="health-head">
            <div>
              <h3>${esc(c.title)}</h3>
              <div class="panel-sub">${esc(c.desc)}</div>
            </div>
            <span class="nav-badge ${c.count ? 'badge-amber' : 'badge-green'}">${c.count}</span>
          </div>
          <div class="health-list">${c.body}</div>
        </div>`
      )
      .join('');
  }

  function renderSimpleHealthItems(items, fixType, detailFn) {
    if (items.length === 0) {
      return '<div class="health-item" style="cursor:default;color:#067647;">&#10003; All clean!</div>';
    }
    return items
      .map(
        (l) => `
        <div class="health-item" data-fix-type="${esc(fixType)}" data-fix-lead="${esc(l.id)}">
          <div>
            <strong>${esc(l.name || '(Blank)')}</strong>
            <div style="font-size:11.5px;color:#667085;">${esc(detailFn(l))}</div>
          </div>
          <button class="btn btn-secondary btn-xs">Fix</button>
        </div>`
      )
      .join('');
  }

  function openDuplicateFixModal(phoneKey) {
    const matches = state.leads.filter((l) => normalizePhone10(l.phone) === phoneKey);
    if (matches.length < 2) {
      showToast('No duplicates remaining for this number.');
      renderAll();
      return;
    }

    const cardsHtml = matches
      .map(
        (l, idx) => `
        <div class="dup-card">
          <div class="dup-card-head">
            <strong>Entry ${idx + 1}: ${esc(l.name || '(Blank)')}</strong>
            <span class="status-pill ${statusClass(l.status)}">${esc(l.status || 'Blank')}</span>
          </div>
          <div class="dup-meta">
            <div><strong>Phone:</strong> ${esc(l.phone)}</div>
            <div><strong>City / Model:</strong> ${esc(l.city || '—')} / ${esc(formatModelName(l.model))}</div>
            <div><strong>Follow-Up Date:</strong> ${formatDisplayDate(l.next_follow_up_date)}</div>
            <div><strong>Logged At:</strong> ${esc(l.logged_at || '—')}</div>
            <div><strong>Notes:</strong> ${esc(l.notes || '—')}</div>
            <div><strong>WA Sent:</strong> ${getSentForLead(l.id).length}x</div>
          </div>
          <div class="btn-group" style="margin-top:8px;">
            <button class="btn btn-primary btn-xs" data-dup-action="keep_merge" data-keep-id="${esc(l.id)}">Keep &amp; Merge Notes</button>
            <button class="btn btn-danger btn-xs" data-dup-action="delete_only" data-delete-id="${esc(l.id)}">Delete This Entry</button>
          </div>
        </div>`
      )
      .join('');

    openModal(
      `Approve Duplicate Fix — ${phoneKey}`,
      `
        <div class="cleanup-highlight danger">
          <strong>Approval required:</strong> Phone number <strong>${esc(phoneKey)}</strong> appears <strong>${matches.length} times</strong>. Review the entries below and explicitly choose which one to keep or delete. Nothing changes until you click a button.
        </div>
        <div class="dup-grid">${cardsHtml}</div>
      `,
      `<button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel (Keep All)</button>`,
      true
    );

    document.getElementById('modalBody').querySelectorAll('[data-dup-action]').forEach((btn) => {
      btn.onclick = async () => {
        const action = btn.dataset.dupAction;
        if (action === 'delete_only') {
          const delId = btn.dataset.deleteId;
          const target = matches.find((m) => m.id === delId);
          if (!target) return;
          if (!confirm(`Confirm DELETE duplicate "${target.name || target.phone}" (${formatDisplayDate(target.next_follow_up_date)})?`)) return;
          const { error } = await sb.from('leads').delete().eq('id', delId);
          if (error) return showToast('Delete failed: ' + error.message, 'error');
          await logCleanupAudit('duplicate_deleted', target, { deleted: true });
          await logActivity(null, target.name, 'cleanup', `Approved duplicate deletion (${target.phone})`);
          closeModal();
          await loadAllData(false);
          showToast('Duplicate deleted (logged in Activity Log).', 'success');
        } else if (action === 'keep_merge') {
          const keepId = btn.dataset.keepId;
          const keeper = matches.find((m) => m.id === keepId);
          const others = matches.filter((m) => m.id !== keepId);
          if (!keeper || others.length === 0) return;

          const extraNotes = others
            .map((o) => o.notes?.trim())
            .filter((n) => n && !(keeper.notes || '').includes(n));
          const mergedNotes = [keeper.notes?.trim(), ...extraNotes].filter(Boolean).join(' | ');
          const mergedCity = keeper.city || others.find((o) => o.city)?.city || '';
          const mergedModel = keeper.model || others.find((o) => o.model)?.model || '';
          const mergedSource = keeper.lead_source || others.find((o) => o.lead_source)?.lead_source || '';

          if (
            !confirm(
              `Approve: Keep "${keeper.name || keeper.phone}" (with merged notes/city) and DELETE ${others.length} duplicate row(s)?`
            )
          ) {
            return;
          }

          const { error: updErr } = await sb
            .from('leads')
            .update({
              notes: mergedNotes,
              city: mergedCity,
              model: mergedModel,
              lead_source: mergedSource,
              updated_by: actorName(),
            })
            .eq('id', keepId);
          if (updErr) return showToast('Merge failed: ' + updErr.message, 'error');

          const delIds = others.map((o) => o.id);
          const { error: delErr } = await sb.from('leads').delete().in('id', delIds);
          if (delErr) return showToast('Merged, but deleting duplicate failed: ' + delErr.message, 'error');

          await logCleanupAudit('duplicate_merged', { keeper, deleted: others }, { kept_id: keepId, merged_notes: mergedNotes });
          await logActivity(keepId, keeper.name, 'cleanup', `Merged & deleted ${others.length} duplicate(s) for ${phoneKey}`);
          closeModal();
          await loadAllData(false);
          showToast('Merged duplicates & saved!', 'success');
        }
      };
    });
  }

  function openSingleCleanupModal(fixType, leadId) {
    const lead = state.leads.find((l) => l.id === leadId);
    if (!lead) return;

    if (fixType === 'invalid_phone') {
      openModal(
        `Fix Phone Number — ${lead.name || '(Unnamed)'}`,
        `
          <div class="cleanup-highlight danger">
            Current phone number <strong>${esc(lead.phone || '(empty)')}</strong> has <strong>${cleanDigits(lead.phone).length} digits</strong> (should be 10 digits for India).
          </div>
          <div class="form-row">
            <label class="field-label" for="fixPhoneInput">
              Enter Correct 10-Digit Mobile Number
              <span class="digit-counter bad" id="fixPhoneCounter">${cleanDigits(lead.phone).length} / 10 digits</span>
            </label>
            <input type="tel" id="fixPhoneInput" value="${esc(cleanDigits(lead.phone))}" placeholder="e.g. 9826012345" autofocus />
          </div>
        `,
        `
          <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
          <button class="btn btn-primary" id="fixApproveBtn">Approve &amp; Save Number</button>
        `
      );
      const inp = document.getElementById('fixPhoneInput');
      const ctr = document.getElementById('fixPhoneCounter');
      const syncCounter = () => {
        const len = cleanDigits(inp.value).length;
        ctr.textContent = `${len} / 10 digits`;
        ctr.className = `digit-counter ${len === 10 ? 'ok' : 'bad'}`;
      };
      syncCounter();
      inp.addEventListener('input', syncCounter);
      document.getElementById('fixApproveBtn').onclick = async () => {
        const digits = normalizePhone10(inp.value);
        if (digits.length !== 10) {
          showToast('Please enter exactly 10 digits.', 'error');
          return;
        }
        await applySingleLeadFix(
          lead,
          { phone: digits, phone_normalized: digits },
          `Fixed phone: ${lead.phone} → ${digits}`,
          { Phone: { old: lead.phone, new: digits } }
        );
      };
    } else if (fixType === 'placeholder') {
      openModal(
        `Update Customer Name`,
        `
          <div class="cleanup-highlight">
            Current name <strong>"${esc(lead.name || '(empty)')}"</strong> looks like a placeholder.
            <div style="margin-top:4px;font-size:12px;">Phone: <strong>${esc(lead.phone)}</strong> · City: ${esc(lead.city || '—')} · Model: ${esc(formatModelName(lead.model))}</div>
            ${lead.notes ? `<div style="font-size:12px;">Notes: ${esc(lead.notes)}</div>` : ''}
          </div>
          <div class="form-row">
            <label class="field-label" for="fixNameInput">Enter Customer's Real Name</label>
            <input type="text" id="fixNameInput" placeholder="e.g. Rajesh Patel" autofocus />
          </div>
        `,
        `
          <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
          <button class="btn btn-primary" id="fixApproveBtn">Approve &amp; Save Name</button>
        `
      );
      document.getElementById('fixApproveBtn').onclick = async () => {
        const newName = document.getElementById('fixNameInput').value.trim();
        if (!newName) return showToast('Enter a valid name.', 'error');
        await applySingleLeadFix(
          lead,
          { name: newName },
          `Updated placeholder name: ${lead.name || '(blank)'} → ${newName}`,
          { Name: { old: lead.name || '(blank)', new: newName } }
        );
      };
    } else if (fixType === 'blank_status' || fixType === 'nonstd_status') {
      const suggested = suggestStandardStatus(lead.status);
      openModal(
        fixType === 'blank_status' ? `Set Missing Status — ${lead.name || lead.phone}` : `Standardize Status — ${lead.name || lead.phone}`,
        `
          <div class="cleanup-highlight">
            ${
              fixType === 'blank_status'
                ? `This lead currently has a <strong>blank status</strong>.`
                : `Current status: <strong>"${esc(lead.status)}"</strong>. Suggested standard label: <strong>"${esc(suggested)}"</strong>.`
            }
            ${lead.notes ? `<div style="margin-top:4px;font-size:12px;">Notes: ${esc(lead.notes)}</div>` : ''}
          </div>
          <div class="form-row">
            <label class="field-label" for="fixStatusSelect">Approved Standard Status</label>
            <select id="fixStatusSelect" class="select-full">
              ${STANDARD_STATUSES.map((s) => `<option value="${esc(s)}" ${s === suggested ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
        `,
        `
          <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
          <button class="btn btn-primary" id="fixApproveBtn">Approve &amp; Update Status</button>
        `
      );
      document.getElementById('fixApproveBtn').onclick = async () => {
        const newStatus = document.getElementById('fixStatusSelect').value;
        if (newStatus === 'Closed - Lost') {
          closeModal();
          openLostReasonModal(lead);
          return;
        }
        if (newStatus === 'Closed - Won') {
          closeModal();
          openConvertCustomerModal(lead);
          return;
        }
        await applySingleLeadFix(
          lead,
          { status: newStatus },
          `Standardized status: "${lead.status || '(blank)'}" → "${newStatus}"`,
          { Status: { old: lead.status || '(blank)', new: newStatus } }
        );
      };
    } else if (fixType === 'far_date') {
      const suggestions = suggestDateFixes(lead.next_follow_up_date);
      openModal(
        `Verify Follow-Up Date — ${lead.name || lead.phone}`,
        `
          <div class="cleanup-highlight">
            Follow-up date is set to <strong>${formatDisplayDate(lead.next_follow_up_date)}</strong> (more than 40 days away).
            <div style="margin-top:4px;font-size:12px;">Logged: ${esc(lead.logged_at || '—')} · Notes: ${esc(lead.notes || '—')}</div>
          </div>
          <div class="quick-dates" style="margin-bottom:12px;">
            <span class="var-hint">Suggested fixes:</span>
            ${suggestions.map((s) => `<button type="button" class="mini-chip" data-suggest-date="${esc(s.value)}">${esc(s.label)}</button>`).join('')}
          </div>
          <div class="form-row">
            <label class="field-label" for="fixDateInput">Select Correct Follow-Up Date</label>
            <input type="date" id="fixDateInput" value="${esc(lead.next_follow_up_date || getTodayIso())}" />
          </div>
        `,
        `
          <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Keep Current Date</button>
          <button class="btn btn-primary" id="fixApproveBtn">Approve New Date</button>
        `
      );
      document.getElementById('modalBody').querySelectorAll('[data-suggest-date]').forEach((b) => {
        b.onclick = () => {
          document.getElementById('fixDateInput').value = b.dataset.suggestDate;
        };
      });
      document.getElementById('fixApproveBtn').onclick = async () => {
        const newDate = document.getElementById('fixDateInput').value.trim();
        if (!newDate) return showToast('Please choose a date.', 'error');
        await applySingleLeadFix(
          lead,
          { next_follow_up_date: newDate },
          `Updated follow-up date: ${formatDisplayDate(lead.next_follow_up_date)} → ${formatDisplayDate(newDate)}`,
          { 'Follow-Up Date': { old: formatDisplayDate(lead.next_follow_up_date), new: formatDisplayDate(newDate) } }
        );
      };
    }
  }

  async function applySingleLeadFix(lead, patch, summary, changes) {
    const fullPatch = { ...patch, updated_by: actorName() };
    const { data, error } = await sb.from('leads').update(fullPatch).eq('id', lead.id).select().single();
    if (error) {
      showToast('Update failed: ' + error.message, 'error');
      return;
    }
    await logCleanupAudit('guided_fix', lead, data);
    await logActivity(lead.id, data.name, 'cleanup', summary, changes);
    closeModal();
    await loadAllData(false);
    showToast('Approved fix applied!', 'success');
  }

  /* =====================================================================
   * Closed - Lost Reason Modal & Closed - Won Convert Modal
   * ===================================================================== */
  function openLostReasonModal(lead, extraEdits = null) {
    let selectedReason = lead.lost_reason || LOST_REASONS[0];
    openModal(
      `Why was "${lead.name || lead.phone}" lost?`,
      `
        <p style="margin-top:0;font-size:13px;color:#475467;">
          This lead will be marked <strong>Closed - Lost</strong>, removed from your follow-up queues, and tracked in <strong>Leads Analysis → Why We Lost Leads</strong>.
        </p>
        <div class="field-label">Select Primary Reason *</div>
        <div class="reason-pills" id="lostReasonPills">
          ${LOST_REASONS.map(
            (r) => `<button type="button" class="reason-pill ${r === selectedReason ? 'active' : ''}" data-reason="${esc(r)}">${esc(r)}</button>`
          ).join('')}
        </div>
        <div class="form-row">
          <label class="field-label" for="lostNotesInput">Additional Details / Feedback (optional)</label>
          <textarea id="lostNotesInput" rows="3" placeholder="e.g. Budget was ₹45k, bought competitor model, wants call after 6 months…">${esc(lead.lost_notes || '')}</textarea>
        </div>
      `,
      `
        <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
        <button class="btn btn-danger" id="confirmLostBtn">Confirm Closed - Lost</button>
      `
    );

    document.getElementById('lostReasonPills').addEventListener('click', (e) => {
      const btn = e.target.closest('.reason-pill');
      if (!btn) return;
      selectedReason = btn.dataset.reason;
      document.querySelectorAll('#lostReasonPills .reason-pill').forEach((p) => p.classList.toggle('active', p === btn));
    });

    document.getElementById('confirmLostBtn').onclick = async () => {
      const lostNotes = document.getElementById('lostNotesInput').value.trim();
      const patch = {
        ...(extraEdits || {}),
        status: 'Closed - Lost',
        lifecycle_stage: 'lost',
        lost_reason: selectedReason,
        lost_notes: lostNotes,
        outcome_at: new Date().toISOString(),
        updated_by: actorName(),
      };
      const { error } = await sb.from('leads').update(patch).eq('id', lead.id);
      if (error) return showToast('Failed to mark lost: ' + error.message, 'error');
      await logActivity(
        lead.id,
        patch.name || lead.name,
        'lost',
        `Marked Closed - Lost — Reason: ${selectedReason}${lostNotes ? ' (' + lostNotes + ')' : ''}`
      );
      closeModal();
      closeLeadDrawer();
      await loadAllData(false);
      showToast('Lead marked Closed - Lost & removed from follow-ups.');
    };
  }

  function openConvertCustomerModal(lead, extraEdits = null, existingCustomer = null) {
    const isEdit = Boolean(existingCustomer);
    const src = existingCustomer
      ? {
          name: existingCustomer.customer_name,
          phone: existingCustomer.phone,
          city: existingCustomer.city,
          branch: existingCustomer.branch,
          sales_person: existingCustomer.sales_person,
          notes: existingCustomer.notes,
          sale_date: existingCustomer.sale_date,
        }
      : {
          name: extraEdits?.name ?? lead?.name ?? '',
          phone: extraEdits?.phone ?? lead?.phone ?? '',
          city: extraEdits?.city ?? lead?.city ?? '',
          branch: extraEdits?.branch ?? lead?.branch ?? '',
          sales_person: extraEdits?.sales_person ?? lead?.sales_person ?? '',
          notes: extraEdits?.notes ?? lead?.notes ?? '',
          sale_date: getTodayIso(),
        };

    const existingItems = isEdit
      ? getItemsForCustomer(existingCustomer.id)
      : splitModelsRaw(extraEdits?.model ?? lead?.model ?? '').map((m) => ({
          model_name: m,
          quantity: 1,
          unit_price: '',
        }));

    if (existingItems.length === 0) {
      existingItems.push({ model_name: '', quantity: 1, unit_price: '' });
    }

    let items = existingItems.map((i) => ({
      model_name: i.model_name || '',
      quantity: Number(i.quantity) || 1,
      unit_price: i.unit_price !== null && i.unit_price !== undefined ? String(i.unit_price) : '',
    }));

    openModal(
      isEdit ? `Edit Customer Sale — ${src.name}` : lead ? `Convert to Customer (Closed - Won)` : `Add Direct Sale / Customer`,
      `
        ${
          !isEdit && lead
            ? `<div class="cleanup-highlight" style="background:var(--wa-soft);border-color:var(--wa-border);color:#067647;">
                Converting <strong>${esc(src.name)}</strong> to a paying Customer — this lead will be marked <strong>Closed - Won</strong>, removed from follow-up queues, and added to <strong>Sales &amp; Customers</strong>.
              </div>`
            : ''
        }
        <div class="form-grid-2">
          <div class="form-row"><label class="field-label">Customer Name *</label><input type="text" id="convName" value="${esc(src.name)}" /></div>
          <div class="form-row"><label class="field-label">Phone Number</label><input type="tel" id="convPhone" value="${esc(src.phone)}" /></div>
          <div class="form-row"><label class="field-label">City / Location</label><input type="text" id="convCity" list="dlCities" value="${esc(src.city)}" /></div>
          <div class="form-row"><label class="field-label">Sale Date *</label><input type="date" id="convDate" value="${esc(src.sale_date || getTodayIso())}" /></div>
          <div class="form-row"><label class="field-label">Branch</label><input type="text" id="convBranch" list="dlBranches" value="${esc(src.branch)}" placeholder="e.g. Indore" /></div>
          <div class="form-row"><label class="field-label">Sales Person</label><input type="text" id="convSales" list="dlSalesPersons" value="${esc(src.sales_person)}" /></div>
        </div>

        <div class="field-label" style="margin-top:4px;">
          <span>Chair Model(s) Sold</span>
          <button type="button" class="btn-link" id="convAddItemBtn">+ Add Another Model</button>
        </div>
        <div class="items-box">
          <div class="item-row" style="font-size:11px;font-weight:600;color:#667085;margin-bottom:4px;">
            <div>Model Name</div><div>Qty</div><div>Unit Price (₹)</div><div></div>
          </div>
          <div id="convItemsList"></div>
          <div class="items-summary">
            <span id="convTotalQty">Total Qty: 0</span>
            <span id="convTotalAmt">Total Amount: ₹0</span>
          </div>
        </div>

        <div class="form-row">
          <label class="field-label">Override Total Sale Amount (₹) <span class="char-count">optional if prices entered above</span></label>
          <input type="text" id="convOverrideTotal" inputmode="decimal" placeholder="Leave blank to auto-sum line items" value="${
            isEdit && items.every((i) => !i.unit_price) && Number(existingCustomer.total_amount) > 0
              ? esc(existingCustomer.total_amount)
              : ''
          }" />
        </div>

        <div class="form-grid-2">
          <div class="form-row"><label class="field-label">Payment Mode</label>
            <select id="convPayMode" class="select-full">
              <option>Cash / UPI</option><option>Bank Transfer</option><option>Finance / EMI</option><option>Card</option><option>Cheque</option>
            </select>
          </div>
          <div class="form-row"><label class="field-label">Amount Paid (₹)</label><input type="text" id="convPaid" inputmode="decimal" placeholder="Defaults to full amount" /></div>
          <div class="form-row"><label class="field-label">Expected Delivery Date</label><input type="date" id="convDeliveryDate" value="${addDaysIso(getTodayIso(), 7)}" /></div>
          <div class="form-row"><label class="field-label">Delivery Address</label><input type="text" id="convAddress" value="${esc(src.city)}" placeholder="Full delivery address…" /></div>
        </div>

        <div class="form-row">
          <label class="field-label">Sale / Delivery Notes</label>
          <textarea id="convNotes" rows="2" placeholder="Invoice #, warranty, special instructions…">${esc(src.notes)}</textarea>
        </div>
      `,
      `
        <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
        <button class="btn btn-whatsapp" id="convSaveBtn">${isEdit ? 'Save Customer Changes' : '&#9733; Save Customer &amp; Sale'}</button>
      `,
      true
    );

    const listEl = document.getElementById('convItemsList');
    const overrideEl = document.getElementById('convOverrideTotal');

    const computeTotals = () => {
      const totalQty = items.reduce((a, i) => a + (Math.max(1, parseInt(i.quantity, 10) || 1)), 0);
      const calcAmt = items.reduce((a, i) => a + (Math.max(1, parseInt(i.quantity, 10) || 1) * (parseFloat(i.unit_price) || 0)), 0);
      const override = parseFloat(overrideEl.value);
      const finalAmt = !isNaN(override) && override >= 0 && overrideEl.value.trim() !== '' ? override : calcAmt;
      document.getElementById('convTotalQty').textContent = `Total Qty: ${totalQty}`;
      document.getElementById('convTotalAmt').textContent = `Total Amount: ${formatINR(finalAmt)}`;
      return { totalQty, finalAmt };
    };

    const renderItems = () => {
      listEl.innerHTML = items
        .map(
          (item, idx) => `
          <div class="item-row" data-idx="${idx}">
            <input type="text" data-field="model_name" list="dlModels" value="${esc(item.model_name)}" placeholder="e.g. R8 Pro" />
            <input type="text" data-field="quantity" inputmode="numeric" value="${esc(item.quantity)}" />
            <input type="text" data-field="unit_price" inputmode="decimal" value="${esc(item.unit_price)}" placeholder="₹ price" />
            <button type="button" class="icon-btn" data-remove="${idx}" title="Remove" ${items.length <= 1 ? 'disabled style="opacity:0.3;"' : ''}>&times;</button>
          </div>`
        )
        .join('');
      listEl.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('input', (e) => {
          const idx = Number(e.target.closest('.item-row').dataset.idx);
          items[idx][e.target.dataset.field] = e.target.value;
          computeTotals();
        });
      });
      listEl.querySelectorAll('[data-remove]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (items.length <= 1) return;
          items.splice(Number(btn.dataset.remove), 1);
          renderItems();
        });
      });
      computeTotals();
    };

    overrideEl.addEventListener('input', computeTotals);
    document.getElementById('convAddItemBtn').onclick = () => {
      items.push({ model_name: '', quantity: 1, unit_price: '' });
      renderItems();
    };
    renderItems();

    document.getElementById('convSaveBtn').onclick = async () => {
      const custName = document.getElementById('convName').value.trim();
      if (!custName) return showToast('Customer name is required.', 'error');
      const saleDate = document.getElementById('convDate').value.trim() || getTodayIso();
      const phone = document.getElementById('convPhone').value.trim();
      const city = document.getElementById('convCity').value.trim();
      const branch = document.getElementById('convBranch').value.trim();
      const salesPerson = document.getElementById('convSales').value.trim();
      const payMode = document.getElementById('convPayMode')?.value || 'Cash / UPI';
      const paidRaw = document.getElementById('convPaid')?.value.trim() || '';
      const expDelDate = document.getElementById('convDeliveryDate')?.value.trim() || '';
      const address = document.getElementById('convAddress')?.value.trim() || '';
      let notes = document.getElementById('convNotes').value.trim();

      const validItems = items
        .map((i) => ({
          model_name: formatModelName(i.model_name.trim() || 'Massage Chair'),
          quantity: Math.max(1, parseInt(i.quantity, 10) || 1),
          unit_price: i.unit_price.trim() !== '' && !isNaN(parseFloat(i.unit_price)) ? Math.max(0, parseFloat(i.unit_price)) : null,
        }))
        .filter((i) => i.model_name);

      if (validItems.length === 0) return showToast('Add at least one chair model.', 'error');
      const { totalQty, finalAmt } = computeTotals();
      const paidAmt = paidRaw !== '' && !isNaN(parseFloat(paidRaw)) ? Math.max(0, parseFloat(paidRaw)) : finalAmt;
      const balanceAmt = Math.max(0, finalAmt - paidAmt);

      if (!isEdit) {
        const orderMetaStr = [
          `Pay: ${payMode}`,
          `Paid: ${formatINR(paidAmt)}`,
          balanceAmt > 0 ? `Bal: ${formatINR(balanceAmt)}` : 'Paid in Full',
          expDelDate ? `Exp Delivery: ${formatDisplayDate(expDelDate)}` : '',
          address ? `Addr: ${address}` : '',
        ].filter(Boolean).join(' | ');
        notes = notes ? `${orderMetaStr} — ${notes}` : orderMetaStr;
      }

      const customerPayload = {
        lead_id: isEdit ? existingCustomer.lead_id : lead?.id || null,
        customer_name: custName,
        phone,
        phone_normalized: normalizePhone10(phone) || null,
        city,
        branch,
        sales_person: salesPerson,
        sale_date: saleDate,
        total_quantity: totalQty,
        total_amount: finalAmt,
        notes,
      };

      let savedCustomer;
      if (isEdit) {
        const { data, error } = await sb.from('customers').update(customerPayload).eq('id', existingCustomer.id).select().single();
        if (error) return showToast('Error updating customer: ' + error.message, 'error');
        savedCustomer = data;
        await sb.from('customer_items').delete().eq('customer_id', existingCustomer.id);
      } else {
        const { data, error } = await sb.from('customers').insert(customerPayload).select().single();
        if (error) return showToast('Error creating customer: ' + error.message, 'error');
        savedCustomer = data;
      }

      const itemRows = validItems.map((i) => ({ ...i, customer_id: savedCustomer.id }));
      const { error: itemErr } = await sb.from('customer_items').insert(itemRows);
      if (itemErr) showToast('Customer saved, but item error: ' + itemErr.message, 'error');

      if (!isEdit && lead) {
        await sb
          .from('leads')
          .update({
            ...(extraEdits || {}),
            status: 'Closed - Won',
            lifecycle_stage: 'won',
            lost_reason: null,
            lost_notes: null,
            outcome_at: new Date().toISOString(),
            updated_by: actorName(),
          })
          .eq('id', lead.id);
        await logActivity(
          lead.id,
          custName,
          'converted',
          `Converted to Customer (${validItems.map((i) => `${i.quantity}x ${i.model_name}`).join(', ')} • ${formatINR(finalAmt)})`
        );
      } else if (!isEdit) {
        await logActivity(
          null,
          custName,
          'converted',
          `Direct sale added (${validItems.map((i) => `${i.quantity}x ${i.model_name}`).join(', ')} • ${formatINR(finalAmt)})`
        );
      }

      closeModal();
      closeLeadDrawer();
      await loadAllData(false);
      showToast(isEdit ? 'Customer updated!' : `Customer "${custName}" added to Sales!`, 'success');
      if (!isEdit) {
        openOrderSummaryPdfModal(savedCustomer, validItems, { payMode, paidAmt, balanceAmt, expDelDate, address });
      }
    };
  }

  function openOrderSummaryPdfModal(customer, items, meta = {}) {
    const itemsText = items.map((i) => `• ${i.quantity}x ${i.model_name}${i.unit_price ? ' @ ' + formatINR(i.unit_price) : ''}`).join('\n');
    const waMessage =
      `Namaste ${customer.customer_name} ji! 🙏\n` +
      `Thank you for your order with *${state.settings.company_name}*!\n\n` +
      `*Order Details:*\n${itemsText}\n` +
      `• Total Amount: *${formatINR(customer.total_amount)}*\n` +
      `• Payment Mode: ${meta.payMode || 'Cash / UPI'}\n` +
      `• Amount Paid: ${formatINR(meta.paidAmt ?? customer.total_amount)}\n` +
      (meta.balanceAmt > 0 ? `• Balance Due: *${formatINR(meta.balanceAmt)}*\n` : '') +
      (meta.expDelDate ? `• Expected Delivery: *${formatDisplayDate(meta.expDelDate)}*\n` : '') +
      (meta.address ? `• Delivery Address: ${meta.address}\n` : '') +
      `\nPlease find your Order Receipt PDF attached. Let us know if you need anything!\n— ${state.settings.sender_name}`;

    openModal(
      `Order Receipt & Approval — ${customer.customer_name}`,
      `
        <div class="cleanup-highlight" style="background:var(--wa-soft);border-color:var(--wa-border);color:#067647;">
          <strong>Approval required:</strong> Download the Order PDF below, then click <strong>Approve &amp; Open WhatsApp</strong> to send it to <strong>${esc(customer.phone)}</strong>.
        </div>
        <div class="form-row">
          <label class="field-label">WhatsApp Order Message</label>
          <textarea id="orderWaMsgBox" rows="9">${esc(waMessage)}</textarea>
        </div>
      `,
      `
        <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Close</button>
        <button class="btn btn-primary" id="downloadOrderPdfBtn">&#128196; Download Order PDF</button>
        <button class="btn btn-whatsapp" id="sendOrderWaBtn">&#128172; Approve &amp; Open WhatsApp</button>
      `,
      true
    );

    document.getElementById('downloadOrderPdfBtn').onclick = () => {
      const w = window.open('', '_blank', 'width=800,height=900');
      if (!w) return showToast('Allow popups to print/save PDF.', 'error');
      const rowsHtml = items
        .map(
          (i) =>
            `<tr><td>${esc(i.model_name)}</td><td>${i.quantity}</td><td>${i.unit_price ? formatINR(i.unit_price) : '—'}</td><td>${i.unit_price ? formatINR(i.quantity * i.unit_price) : '—'}</td></tr>`
        )
        .join('');
      w.document.write(`<!DOCTYPE html><html><head><title>Order Receipt - ${esc(customer.customer_name)}</title>
        <style>body{font-family:Arial,sans-serif;padding:36px;color:#111;max-width:720px;margin:auto}h1{color:#5b3f86;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:18px 0}th,td{border:1px solid #ddd;padding:9px;text-align:left}th{background:#f5f6f9}.tot{font-size:18px;font-weight:bold;text-align:right;margin-top:12px}</style>
        </head><body>
        <h1>${esc(state.settings.company_name)} — Order Confirmation</h1>
        <p>${esc(state.settings.showroom_info)} | Date: ${formatDisplayDate(customer.sale_date)}</p><hr/>
        <p><strong>Customer:</strong> ${esc(customer.customer_name)}<br/><strong>Phone:</strong> ${esc(customer.phone)}<br/><strong>Delivery Address:</strong> ${esc(meta.address || customer.city || '—')}<br/><strong>Expected Delivery:</strong> ${meta.expDelDate ? formatDisplayDate(meta.expDelDate) : '—'}</p>
        <table><thead><tr><th>Model</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead><tbody>${rowsHtml}</tbody></table>
        <div class="tot">Total: ${formatINR(customer.total_amount)} | Paid: ${formatINR(meta.paidAmt ?? customer.total_amount)}${meta.balanceAmt > 0 ? ' | Balance: ' + formatINR(meta.balanceAmt) : ''}</div>
        <p style="margin-top:24px;font-size:12px;color:#555;">Payment Mode: ${esc(meta.payMode || 'Cash / UPI')}<br/>Notes: ${esc(customer.notes || '—')}</p>
        <script>window.onload=()=>{window.print();}<\/script></body></html>`);
      w.document.close();
    };

    document.getElementById('sendOrderWaBtn').onclick = async () => {
      if (!isValidPhone(customer.phone)) return showToast('Invalid phone number.', 'error');
      const msg = document.getElementById('orderWaMsgBox').value.trim();
      openWaLink(buildWaUrl(customer.phone, msg, state.settings.wa_mode), state.settings.wa_mode);
      await logActivity(customer.lead_id || null, customer.customer_name, 'whatsapp_sent', 'Approved & sent Order Details WhatsApp');
      closeModal();
      showToast('Opened WhatsApp — attach the downloaded PDF & hit Send!', 'success');
    };
  }

  function openGoogleReviewModal(customer) {
    const msg =
      `Namaste ${customer.customer_name} ji! 🙏\n` +
      `Hope you are enjoying your *${state.settings.company_name}* massage chair!\n\n` +
      `If you loved our product & service, we would really appreciate a quick 5-star Google review:\n${GOOGLE_REVIEW_URL}\n\n` +
      `Thank you for your support! 😊\n— ${state.settings.sender_name}`;
    openModal(
      `Send Google Review Request — ${customer.customer_name}`,
      `
        <div class="cleanup-highlight">
          <strong>Approval required (15+ days since sale):</strong> Review the message below before opening WhatsApp for <strong>${esc(customer.phone)}</strong>.
        </div>
        <div class="form-row">
          <label class="field-label">Google Review Message</label>
          <textarea id="reviewWaMsgBox" rows="7">${esc(msg)}</textarea>
        </div>
      `,
      `
        <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
        <button class="btn btn-whatsapp" id="approveReviewWaBtn">&#128172; Approve &amp; Open WhatsApp</button>
      `
    );
    document.getElementById('approveReviewWaBtn').onclick = async () => {
      if (!isValidPhone(customer.phone)) return showToast('Invalid phone number.', 'error');
      openWaLink(buildWaUrl(customer.phone, document.getElementById('reviewWaMsgBox').value.trim(), state.settings.wa_mode), state.settings.wa_mode);
      await logActivity(customer.lead_id || null, customer.customer_name, 'whatsapp_sent', 'Approved & sent 15-day Google Review request');
      closeModal();
      showToast('Opened WhatsApp with Google Review request!', 'success');
    };
  }

  /* =====================================================================
   * Sales & Customers View
   * ===================================================================== */
  function getAvailableSaleYears() {
    const years = new Set([String(new Date().getFullYear())]);
    for (const c of state.customers) {
      if (c.sale_date && c.sale_date.length >= 4) years.add(c.sale_date.slice(0, 4));
    }
    return [...years].sort().reverse();
  }

  function renderSalesCustomersView() {
    const today = getTodayIso();
    const thisMonth = today.slice(0, 7);
    const thisYear = today.slice(0, 4);

    const selectedYear = state.custFilterYear || thisYear;
    const yearCust = state.customers.filter((c) => (c.sale_date || '').startsWith(selectedYear));
    const allAmt = state.customers.reduce((a, c) => a + Number(c.total_amount || 0), 0);
    const allQty = state.customers.reduce((a, c) => a + Number(c.total_quantity || 0), 0);
    const yearAmt = yearCust.reduce((a, c) => a + Number(c.total_amount || 0), 0);
    const yearQty = yearCust.reduce((a, c) => a + Number(c.total_quantity || 0), 0);

    // Populate dropdowns
    const yearEl = document.getElementById('custFilterYear');
    yearEl.innerHTML =
      '<option value="">All Years</option>' +
      getAvailableSaleYears().map((y) => `<option value="${y}">${y}</option>`).join('');
    yearEl.value = state.custFilterYear;
    const monthEl = document.getElementById('custFilterMonth');
    if (monthEl) monthEl.value = state.custFilterMonth;

    const cityMapCust = new Map();
    for (const c of state.customers) {
      const ck = state.dicts.city.keyOf(c.city);
      if (ck) cityMapCust.set(ck, state.dicts.city.labelForKey(ck));
    }
    const cityEl = document.getElementById('custFilterCity');
    cityEl.innerHTML =
      '<option value="">All Cities</option>' +
      [...cityMapCust.entries()].sort((a, b) => a[1].localeCompare(b[1]))
        .map(([k, lbl]) => `<option value="${esc(k)}">${esc(lbl)}</option>`).join('');
    cityEl.value = state.custFilterCity;

    const modelMapCust = new Map();
    for (const i of state.customerItems) {
      const mk = state.dicts.model.keyOf(i.model_name);
      if (mk) modelMapCust.set(mk, state.dicts.model.labelForKey(mk));
    }
    const modelEl = document.getElementById('custFilterModel');
    modelEl.innerHTML =
      '<option value="">All Models</option>' +
      [...modelMapCust.entries()].sort((a, b) => a[1].localeCompare(b[1]))
        .map(([k, lbl]) => `<option value="${esc(k)}">${esc(lbl)}</option>`).join('');
    modelEl.value = state.custFilterModel;

    // Filter
    const q = state.custSearch.trim().toLowerCase();
    const filtered = state.customers.filter((c) => {
      if (state.custFilterYear && !(c.sale_date || '').startsWith(state.custFilterYear)) return false;
      if (state.custFilterMonth && (c.sale_date || '').slice(5, 7) !== state.custFilterMonth) return false;
      if (state.custFilterCity && state.dicts.city.keyOf(c.city) !== state.custFilterCity) return false;
      const items = getItemsForCustomer(c.id);
      if (state.custFilterModel && !items.some((i) => state.dicts.model.keyOf(i.model_name) === state.custFilterModel)) return false;
      if (q) {
        const modelsTxt = items.map((i) => i.model_name).join(' ');
        const hay = `${c.customer_name} ${c.phone} ${c.city} ${c.branch} ${c.sales_person} ${modelsTxt} ${c.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      switch (state.custSortBy) {
        case 'date_asc':
          return (a.sale_date || '').localeCompare(b.sale_date || '');
        case 'amount_desc':
          return Number(b.total_amount || 0) - Number(a.total_amount || 0);
        case 'name':
          return (a.customer_name || '').localeCompare(b.customer_name || '');
        case 'date_desc':
        default:
          return (b.sale_date || '').localeCompare(a.sale_date || '');
      }
    });

    const filteredRev = filtered.reduce((a, c) => a + Number(c.total_amount || 0), 0);
    const filteredQty = filtered.reduce((a, c) => a + Number(c.total_quantity || 0), 0);
    const filteredAov = filtered.length ? filteredRev / filtered.length : 0;

    setText('cust-kpi-count', filtered.length);
    setText('cust-kpi-units', `${filteredQty} chair${filteredQty === 1 ? '' : 's'} sold`);
    setText('cust-kpi-month', formatINR(filteredRev));
    setText('cust-kpi-month-units', `Avg order: ${formatINR(filteredAov)}`);
    setText('cust-kpi-year-label', `Year Total (${selectedYear})`);
    setText('cust-kpi-year', formatINR(yearAmt));
    setText('cust-kpi-year-units', `${yearQty} unit${yearQty === 1 ? '' : 's'} • ${yearCust.length} sale${yearCust.length === 1 ? '' : 's'}`);
    setText('cust-kpi-total', formatINR(allAmt));
    setText('cust-kpi-aov', `${state.customers.length} customers · ${allQty} units`);

    const sumFiltered = filteredRev;
    document.getElementById('custTableCountLabel').textContent = `Showing ${filtered.length} of ${state.customers.length} customers`;
    document.getElementById('custTableSumLabel').textContent = `Filtered Total: ${formatINR(sumFiltered)}`;

    const tbody = document.getElementById('customersTableBody');
    const emptyEl = document.getElementById('customersEmptyState');
    if (filtered.length === 0) {
      tbody.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    tbody.innerHTML = filtered
      .map((c) => {
        const items = getItemsForCustomer(c.id);
        const itemTags = items.length
          ? items.map((i) => `<span class="model-pill">${i.quantity}x ${esc(i.model_name)}</span>`).join(' ')
          : '—';
        const daysSinceSale = c.sale_date ? -diffDaysFromToday(c.sale_date) : 0;
        const reviewDue = daysSinceSale >= 15;
        return `
          <tr data-cust-id="${esc(c.id)}">
            <td data-label="Customer">
              <div class="lead-name">${esc(c.customer_name)} ${reviewDue ? '<span class="review-due-pill">&#9733; Review Due (15d+)</span>' : ''}</div>
              <div class="lead-sub">${c.lead_id ? 'Converted from Lead' : 'Direct Sale'}${c.sales_person ? ' · ' + esc(c.sales_person) : ''}</div>
            </td>
            <td data-label="Phone" class="phone-cell">${esc(c.phone || '—')}</td>
            <td data-label="City / Branch">
              <div>${c.city ? esc(titleCaseCity(c.city)) : '—'}</div>
              ${c.branch ? `<div class="lead-sub">${esc(c.branch)}</div>` : ''}
            </td>
            <td data-label="Models">${itemTags}</td>
            <td data-label="Sale Date" style="white-space:nowrap;">${formatDisplayDate(c.sale_date)}</td>
            <td data-label="Qty"><strong>${c.total_quantity}</strong></td>
            <td data-label="Amount" style="white-space:nowrap;"><strong class="text-green">${formatINR(c.total_amount)}</strong></td>
            <td data-label="Notes"><div class="notes-text">${esc(c.notes || '—')}</div></td>
            <td class="col-actions">
              <div class="row-actions">
                ${c.phone && isValidPhone(c.phone) && reviewDue ? `<button class="btn btn-outline-green btn-xs" data-cust-action="review" data-cust-id="${esc(c.id)}">Review</button>` : ''}
                ${c.phone && isValidPhone(c.phone) ? `<button class="btn btn-whatsapp btn-xs" data-cust-action="wa" data-cust-id="${esc(c.id)}">WA</button>` : ''}
                <button class="btn btn-secondary btn-xs" data-cust-action="edit" data-cust-id="${esc(c.id)}">Edit</button>
                <button class="btn btn-ghost btn-xs text-rose" data-cust-action="delete" data-cust-id="${esc(c.id)}">&times;</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  /* =====================================================================
   * Pure CSS Chart Renderers
   * ===================================================================== */
  function renderColumnChart(points, colorClass = '', formatter = (v) => v) {
    const max = Math.max(1, ...points.map((p) => p.value));
    const bars = points
      .map((p) => {
        const pct = p.value > 0 ? Math.max(4, Math.round((p.value / max) * 145)) : 2;
        return `
          <div class="col-chart-bar-wrap" title="${esc(p.tooltip || `${p.label}: ${formatter(p.value)}`)}">
            <div class="col-chart-val">${p.value > 0 ? esc(formatter(p.value)) : ''}</div>
            <div class="col-chart-bar ${p.value > 0 ? colorClass : 'bar-zero'}" style="height:${pct}px;"></div>
          </div>`;
      })
      .join('');
    const labels = points.map((p) => `<div class="col-chart-label">${esc(p.label)}</div>`).join('');
    return `<div class="col-chart-wrap"><div class="col-chart">${bars}</div><div class="col-chart-labels">${labels}</div></div>`;
  }

  function renderHBarList(rows, colorClass = '', emptyText = 'No data yet for this period.') {
    if (!rows || rows.length === 0) {
      return `<div style="color:#667085;font-size:13px;padding:12px 0;">${esc(emptyText)}</div>`;
    }
    const max = Math.max(1, ...rows.map((r) => r.value));
    return (
      '<div class="hbar-list">' +
      rows
        .map((r) => {
          const pct = Math.max(2, Math.round((r.value / max) * 100));
          return `
            <div class="hbar-row">
              <div class="hbar-top">
                <span class="hbar-name">${esc(r.name)}</span>
                <span class="hbar-stat">${esc(r.stat)}</span>
              </div>
              <div class="hbar-track"><div class="hbar-fill ${colorClass}" style="width:${pct}%;"></div></div>
            </div>`;
        })
        .join('') +
      '</div>'
    );
  }

  /* =====================================================================
   * Sales Analysis View (Monthly, Yearly, Models, Cities, Sources)
   * ===================================================================== */
  function filterCustomersByPeriod(customers) {
    const today = getTodayIso();
    const thisMonth = today.slice(0, 7);
    const thisYear = today.slice(0, 4);
    const prevYear = String(Number(thisYear) - 1);
    const lastMonthDate = new Date();
    lastMonthDate.setDate(1);
    lastMonthDate.setMonth(lastMonthDate.getMonth() - 1);
    const lastMonth = toIsoDate(lastMonthDate).slice(0, 7);
    const last90 = addDaysIso(today, -90);

    switch (state.salesPeriod) {
      case 'this_month':
        return customers.filter((c) => (c.sale_date || '').startsWith(thisMonth));
      case 'last_month':
        return customers.filter((c) => (c.sale_date || '').startsWith(lastMonth));
      case 'last_90':
        return customers.filter((c) => (c.sale_date || '') >= last90 && (c.sale_date || '') <= today);
      case 'this_year':
        return customers.filter((c) => (c.sale_date || '').startsWith(state.salesYear || thisYear));
      case 'last_year':
        return customers.filter((c) => (c.sale_date || '').startsWith(prevYear));
      case 'all':
      default:
        return customers.slice();
    }
  }

  function renderSalesAnalyticsView() {
    const yearPicker = document.getElementById('salesYearPicker');
    const years = getAvailableSaleYears();
    yearPicker.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
    if (!years.includes(state.salesYear)) state.salesYear = years[0];
    yearPicker.value = state.salesYear;
    yearPicker.hidden = state.salesPeriod !== 'this_year';

    const spSelect = document.getElementById('salesPersonFilter');
    if (spSelect) {
      spSelect.innerHTML =
        '<option value="">All Sales Persons</option>' +
        state.dicts.sales.allOptions().map((o) => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join('');
      spSelect.value = state.salesPersonFilter;
    }

    const today = getTodayIso();
    const thisMonth = today.slice(0, 7);
    const thisYear = today.slice(0, 4);
    const scopedCustomers = state.salesPersonFilter
      ? state.customers.filter((c) => state.dicts.sales.keyOf(c.sales_person) === state.salesPersonFilter)
      : state.customers;
    const periodCustomers = filterCustomersByPeriod(scopedCustomers);
    const periodIds = new Set(periodCustomers.map((c) => c.id));
    const periodItems = state.customerItems.filter((i) => periodIds.has(i.customer_id));

    const periodRev = periodCustomers.reduce((a, c) => a + Number(c.total_amount || 0), 0);
    const periodUnits = periodCustomers.reduce((a, c) => a + Number(c.total_quantity || 0), 0);
    const periodAov = periodCustomers.length ? periodRev / periodCustomers.length : 0;

    const thisMonthRev = state.customers
      .filter((c) => (c.sale_date || '').startsWith(thisMonth))
      .reduce((a, c) => a + Number(c.total_amount || 0), 0);
    const thisYearRev = state.customers
      .filter((c) => (c.sale_date || '').startsWith(thisYear))
      .reduce((a, c) => a + Number(c.total_amount || 0), 0);

    // Model aggregation in period (canonical case-insensitive + typo-tolerant!)
    const modelMap = {};
    for (const item of periodItems) {
      const m = canonicalModelLabel(item.model_name);
      if (!modelMap[m]) modelMap[m] = { units: 0, rev: 0 };
      const qty = Number(item.quantity || 1);
      modelMap[m].units += qty;
      modelMap[m].rev += item.unit_price ? qty * Number(item.unit_price) : 0;
    }
    const modelRows = Object.entries(modelMap)
      .sort((a, b) => b[1].units - a[1].units || b[1].rev - a[1].rev)
      .map(([name, d]) => ({
        name,
        value: d.units,
        rev: d.rev,
        stat: `${d.units} unit${d.units === 1 ? '' : 's'}${d.rev > 0 ? ' · ' + formatINR(d.rev) : ''}`,
      }));

    // City aggregation in period
    const cityMap = {};
    for (const c of periodCustomers) {
      const city = titleCaseCity(c.city);
      if (!cityMap[city]) cityMap[city] = { count: 0, units: 0, rev: 0 };
      cityMap[city].count += 1;
      cityMap[city].units += Number(c.total_quantity || 0);
      cityMap[city].rev += Number(c.total_amount || 0);
    }
    const cityRows = Object.entries(cityMap)
      .sort((a, b) => b[1].rev - a[1].rev || b[1].units - a[1].units)
      .map(([name, d]) => ({
        name,
        value: d.rev > 0 ? d.rev : d.units,
        stat: `${d.count} cust · ${d.units} unit${d.units === 1 ? '' : 's'} · ${formatINR(d.rev)}`,
      }));

    // Salesperson aggregation (canonical case-insensitive)
    const spMap = {};
    for (const c of periodCustomers) {
      const sp = c.sales_person?.trim() ? state.dicts.sales.labelOf(c.sales_person) : 'Unassigned';
      if (!spMap[sp]) spMap[sp] = { count: 0, units: 0, rev: 0 };
      spMap[sp].count += 1;
      spMap[sp].units += Number(c.total_quantity || 0);
      spMap[sp].rev += Number(c.total_amount || 0);
    }
    const spRows = Object.entries(spMap)
      .sort((a, b) => b[1].rev - a[1].rev)
      .map(([name, d]) => ({
        name,
        value: d.rev > 0 ? d.rev : d.units,
        stat: `${d.count} sale${d.count === 1 ? '' : 's'} · ${d.units} unit${d.units === 1 ? '' : 's'} · ${formatINR(d.rev)}`,
      }));

    // Source ROI (joins customer.lead_id back to lead.lead_source)
    const leadById = new Map(state.leads.map((l) => [l.id, l]));
    const srcMap = {};
    for (const c of periodCustomers) {
      const linked = c.lead_id ? leadById.get(c.lead_id) : null;
      const src = linked?.lead_source?.trim()
        ? state.dicts.source.labelOf(linked.lead_source)
        : c.lead_id ? 'Unknown Source' : 'Direct / Walk-in';
      if (!srcMap[src]) srcMap[src] = { count: 0, rev: 0 };
      srcMap[src].count += 1;
      srcMap[src].rev += Number(c.total_amount || 0);
    }
    const srcRows = Object.entries(srcMap)
      .sort((a, b) => b[1].rev - a[1].rev || b[1].count - a[1].count)
      .map(([name, d]) => ({
        name,
        value: d.count,
        stat: `${d.count} cust · ${formatINR(d.rev)}`,
      }));

    // Monthly Sales Chart for selected year (respects Sales Person filter!)
    const chartYear =
      state.salesPeriod === 'last_year'
        ? String(Number(thisYear) - 1)
        : state.salesPeriod === 'last_month'
        ? (() => {
            const d = new Date();
            d.setDate(1);
            d.setMonth(d.getMonth() - 1);
            return String(d.getFullYear());
          })()
        : state.salesYear;
    const monthly = MONTH_NAMES.map((m, idx) => {
      const mm = String(idx + 1).padStart(2, '0');
      const prefix = `${chartYear}-${mm}`;
      const rows = scopedCustomers.filter((c) => (c.sale_date || '').startsWith(prefix));
      const rev = rows.reduce((a, c) => a + Number(c.total_amount || 0), 0);
      const units = rows.reduce((a, c) => a + Number(c.total_quantity || 0), 0);
      return {
        label: m,
        full: `${MONTH_FULL[idx]} ${chartYear}`,
        count: rows.length,
        units,
        rev,
        aov: rows.length ? rev / rows.length : 0,
      };
    });

    const convRate = state.leads.length ? ((state.customers.length / state.leads.length) * 100).toFixed(1) : '0.0';
    const topModel = modelRows[0]?.name || '—';
    const topCity = cityRows[0]?.name || '—';

    const monthlyTableRows = monthly
      .map((m, idx) => {
        const prev = idx > 0 ? monthly[idx - 1].rev : 0;
        let growth = '—';
        if (prev > 0 && m.rev > 0) {
          const pct = ((m.rev - prev) / prev) * 100;
          growth = `<span class="${pct >= 0 ? 'growth-pos' : 'growth-neg'}">${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%</span>`;
        }
        return `
          <tr>
            <td><strong>${m.full}</strong></td>
            <td>${m.count}</td>
            <td>${m.units}</td>
            <td><strong>${formatINR(m.rev)}</strong></td>
            <td>${m.count ? formatINR(m.aov) : '—'}</td>
            <td>${growth}</td>
          </tr>`;
      })
      .join('');

    const chartYearRev = monthly.reduce((a, m) => a + m.rev, 0);
    const chartYearUnits = monthly.reduce((a, m) => a + m.units, 0);
    const allTimeRev = scopedCustomers.reduce((a, c) => a + Number(c.total_amount || 0), 0);

    document.getElementById('salesAnalyticsContent').innerHTML = `
      <div class="kpi-grid kpi-grid-6">
        <div class="kpi-card static-card">
          <div class="kpi-label">Customers (Period)</div>
          <div class="kpi-value text-green">${periodCustomers.length}</div>
          <div class="kpi-hint">${periodUnits} unit${periodUnits === 1 ? '' : 's'} sold</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">Revenue (Period)</div>
          <div class="kpi-value text-purple">${formatINRShort(periodRev)}</div>
          <div class="kpi-hint">Avg: ${formatINRShort(periodAov)}</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">Year Total (${chartYear})</div>
          <div class="kpi-value text-indigo">${formatINRShort(chartYearRev)}</div>
          <div class="kpi-hint">${chartYearUnits} unit${chartYearUnits === 1 ? '' : 's'}</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">Till-Date Total</div>
          <div class="kpi-value text-amber">${formatINRShort(allTimeRev)}</div>
          <div class="kpi-hint">${scopedCustomers.length} customer${scopedCustomers.length === 1 ? '' : 's'}</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">Top Model (Period)</div>
          <div class="kpi-value" style="font-size:20px;">${esc(topModel)}</div>
          <div class="kpi-hint">${modelRows[0] ? modelRows[0].value + ' unit(s)' : 'No sales yet'}</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">Top City (Period)</div>
          <div class="kpi-value" style="font-size:20px;">${esc(topCity)}</div>
          <div class="kpi-hint">Lead→Cust: ${convRate}%</div>
        </div>
      </div>

      <div class="analytics-grid">
        <div class="analytics-card span-2">
          <h3>Monthly Sales Chart (${chartYear})</h3>
          <div class="analytics-sub">Hover any bar to inspect customers, units, and exact ₹ revenue</div>
          ${renderColumnChart(
            monthly.map((m) => ({
              label: m.label,
              value: m.rev,
              tooltip: `${m.full}: ${formatINR(m.rev)} (${m.units} units, ${m.count} customers)`,
            })),
            'bar-green',
            formatINRShort
          )}
        </div>

        <div class="analytics-card">
          <h3>Most Sold Models (Selected Period)</h3>
          <div class="analytics-sub">Ranked by chair units sold</div>
          ${renderHBarList(modelRows, 'green', 'No model sales recorded in this period yet.')}
        </div>

        <div class="analytics-card">
          <h3>City-Wise Sales Data</h3>
          <div class="analytics-sub">Revenue &amp; units by customer city</div>
          ${renderHBarList(cityRows, 'blue', 'No city sales recorded in this period yet.')}
        </div>

        <div class="analytics-card">
          <h3>Sales by Lead Source</h3>
          <div class="analytics-sub">Which enquiry source converts to paying customers</div>
          ${renderHBarList(srcRows, '', 'No sales recorded yet.')}
        </div>

        <div class="analytics-card">
          <h3>Sales Person Performance</h3>
          <div class="analytics-sub">Sales &amp; revenue by assigned owner</div>
          ${renderHBarList(spRows, 'amber', 'No sales recorded yet.')}
        </div>

        <div class="analytics-card span-2">
          <h3>Monthly Sales Breakdown Table (${chartYear})</h3>
          <div class="analytics-sub">Month-over-month revenue growth</div>
          <div class="table-wrap">
            <table class="diff-table">
              <thead>
                <tr>
                  <th>Month</th><th>Customers</th><th>Units Sold</th><th>Revenue (₹)</th><th>Avg Order (₹)</th><th>MoM Growth</th>
                </tr>
              </thead>
              <tbody>${monthlyTableRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  /* =====================================================================
   * Leads & Follow-Up Analysis View (incl. Why We Lost Leads!)
   * ===================================================================== */
  function filterLeadsByPeriod(leads) {
    const today = getTodayIso();
    const thisMonth = today.slice(0, 7);
    const thisYear = today.slice(0, 4);
    const last30 = addDaysIso(today, -30);
    const last7 = addDaysIso(today, -7);

    // Filter by scheduled follow-up date (falling back to outcome_at / created_at if no follow-up date)
    const refIso = (l) =>
      l.next_follow_up_date || (l.outcome_at ? l.outcome_at.slice(0, 10) : l.created_at ? l.created_at.slice(0, 10) : '');
    switch (state.leadsPeriod) {
      case 'this_month':
        return leads.filter((l) => refIso(l).startsWith(thisMonth));
      case 'last_30':
        return leads.filter((l) => refIso(l) >= last30 && refIso(l) <= today);
      case 'last_7':
        return leads.filter((l) => refIso(l) >= last7 && refIso(l) <= today);
      case 'this_year':
        return leads.filter((l) => refIso(l).startsWith(thisYear));
      case 'all':
      default:
        return leads.slice();
    }
  }

  function renderLeadsAnalyticsView() {
    const leads = filterLeadsByPeriod(state.leads);
    const active = leads.filter(isActiveLead);
    const leadsWon = leads.filter((l) => getEffectiveStage(l) === 'won');
    const directSales = filterCustomersByPeriod(state.customers.filter((c) => !c.lead_id));
    const wonCount = leadsWon.length + directSales.length;
    const lost = leads.filter((l) => getEffectiveStage(l) === 'lost');
    const today = getTodayIso();
    const overdue = active.filter((l) => l.next_follow_up_date && l.next_follow_up_date < today);
    const dueToday = active.filter((l) => l.next_follow_up_date === today);

    const totalBase = leads.length + directSales.length;
    const convRate = totalBase ? ((wonCount / totalBase) * 100).toFixed(1) : '0.0';
    const closedTotal = wonCount + lost.length;
    const winRate = closedTotal ? ((wonCount / closedTotal) * 100).toFixed(1) : '—';

    // Contacted vs Never Messaged (among active leads)
    const contactedIds = new Set(state.sentLog.map((s) => s.lead_id));
    const activeContacted = active.filter((l) => contactedIds.has(l.id)).length;
    const activeNever = active.length - activeContacted;

    // Status funnel
    const statusMap = {};
    for (const l of leads) {
      const s = l.status?.trim() ? state.dicts.status.labelOf(l.status) : '(Blank)';
      statusMap[s] = (statusMap[s] || 0) + 1;
    }
    const statusRows = Object.entries(statusMap)
      .sort((a, b) => b[1] - a[1])
      .map(([name, cnt]) => ({
        name,
        value: cnt,
        stat: `${cnt} (${leads.length ? ((cnt / leads.length) * 100).toFixed(1) : 0}%)`,
      }));

    // Why We Lost Leads
    const lostReasonMap = {};
    for (const l of lost) {
      const r = l.lost_reason?.trim() || 'Unspecified Reason';
      lostReasonMap[r] = (lostReasonMap[r] || 0) + 1;
    }
    const lostReasonRows = Object.entries(lostReasonMap)
      .sort((a, b) => b[1] - a[1])
      .map(([name, cnt]) => ({
        name,
        value: cnt,
        stat: `${cnt} (${lost.length ? ((cnt / lost.length) * 100).toFixed(0) : 0}%)`,
      }));

    // Next 14 days follow-up workload
    const next14 = Array.from({ length: 14 }, (_, i) => {
      const iso = addDaysIso(today, i);
      const cnt = state.leads.filter((l) => isActiveLead(l) && l.next_follow_up_date === iso).length;
      return {
        label: `${iso.slice(8, 10)}/${iso.slice(5, 7)}`,
        value: cnt,
        tooltip: `${formatDisplayDate(iso)}: ${cnt} active follow-up(s)`,
      };
    });

    // Last 14 days WhatsApp activity
    const waLast14 = Array.from({ length: 14 }, (_, i) => {
      const iso = addDaysIso(today, i - 13);
      const cnt = state.sentLog.filter((s) => toIsoDate(new Date(s.sent_at)) === iso).length;
      return {
        label: `${iso.slice(8, 10)}/${iso.slice(5, 7)}`,
        value: cnt,
        tooltip: `${formatDisplayDate(iso)}: ${cnt} WhatsApp message(s) logged`,
      };
    });

    // Model-wise leads & conversions
    const modelMap = {};
    for (const l of leads) {
      const parts = splitModelsRaw(l.model);
      parts.forEach((m) => {
        const key = m || 'Unspecified';
        if (!modelMap[key]) modelMap[key] = { total: 0, won: 0, lost: 0 };
        modelMap[key].total += 1;
        if (getEffectiveStage(l) === 'won') modelMap[key].won += 1;
        if (getEffectiveStage(l) === 'lost') modelMap[key].lost += 1;
      });
    }
    const modelRows = Object.entries(modelMap)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 10)
      .map(([name, d]) => ({
        name,
        value: d.total,
        stat: `${d.total} leads · ${d.won} won · ${d.lost} lost`,
      }));

    // City-wise leads
    const cityMap = {};
    for (const l of leads) {
      const c = titleCaseCity(l.city);
      if (!cityMap[c]) cityMap[c] = { total: 0, won: 0, lost: 0 };
      cityMap[c].total += 1;
      if (getEffectiveStage(l) === 'won') cityMap[c].won += 1;
      if (getEffectiveStage(l) === 'lost') cityMap[c].lost += 1;
    }
    const cityRows = Object.entries(cityMap)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 10)
      .map(([name, d]) => ({
        name,
        value: d.total,
        stat: `${d.total} leads · ${d.won} won · ${d.lost} lost`,
      }));

    // Lead source breakdown (canonical case-insensitive)
    const srcMap = {};
    for (const l of leads) {
      const s = l.lead_source?.trim() ? state.dicts.source.labelOf(l.lead_source) : 'Unspecified';
      if (!srcMap[s]) srcMap[s] = { total: 0, won: 0, lost: 0 };
      srcMap[s].total += 1;
      if (getEffectiveStage(l) === 'won') srcMap[s].won += 1;
      if (getEffectiveStage(l) === 'lost') srcMap[s].lost += 1;
    }
    const srcRows = Object.entries(srcMap)
      .sort((a, b) => b[1].total - a[1].total)
      .map(([name, d]) => ({
        name,
        value: d.total,
        stat: `${d.total} leads · ${d.won} won · ${d.lost} lost`,
      }));

    const filteredLost = state.lostReasonFilter
      ? lost.filter((l) => (l.lost_reason || 'Unspecified Reason') === state.lostReasonFilter)
      : lost;

    const lostTableHtml =
      filteredLost.length === 0
        ? '<div style="color:#667085;font-size:13px;padding:14px;">No Closed - Lost leads yet. When you mark a lead Closed - Lost, you\'ll be asked for the reason and it will appear here.</div>'
        : `<div class="table-wrap"><table class="diff-table">
            <thead><tr><th>Lead</th><th>Model / City</th><th>Lost Reason</th><th>Details</th><th>Closed On</th></tr></thead>
            <tbody>
              ${filteredLost
                .map(
                  (l) => `
                <tr data-analytics-lead="${esc(l.id)}" style="cursor:pointer;">
                  <td><strong>${esc(l.name || l.phone)}</strong><div class="lead-sub">${esc(l.phone)}</div></td>
                  <td>${esc(formatModelName(l.model))} · ${esc(l.city || '—')}</td>
                  <td><span class="issue-pill issue-error">${esc(l.lost_reason || 'Unspecified')}</span></td>
                  <td>${esc(l.lost_notes || '—')}</td>
                  <td style="white-space:nowrap;">${esc(formatDateTime(l.outcome_at || l.updated_at))}</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table></div>`;

    document.getElementById('leadsAnalyticsContent').innerHTML = `
      <div class="kpi-grid kpi-grid-6">
        <div class="kpi-card static-card">
          <div class="kpi-label">Total Leads</div>
          <div class="kpi-value text-indigo">${leads.length}</div>
          <div class="kpi-hint">${active.length} active follow-ups</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">Overdue</div>
          <div class="kpi-value text-rose">${overdue.length}</div>
          <div class="kpi-hint">${dueToday.length} due today</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">Closed - Won</div>
          <div class="kpi-value text-green">${wonCount}</div>
          <div class="kpi-hint">Conversion: ${convRate}%${directSales.length ? ` (${directSales.length} direct)` : ''}</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">Closed - Lost</div>
          <div class="kpi-value text-rose">${lost.length}</div>
          <div class="kpi-hint">Win rate: ${winRate === '—' ? '—' : winRate + '%'}</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">WA Contacted</div>
          <div class="kpi-value text-purple">${activeContacted}</div>
          <div class="kpi-hint">${activeNever} never messaged</div>
        </div>
        <div class="kpi-card static-card">
          <div class="kpi-label">WA Messages</div>
          <div class="kpi-value text-amber">${state.sentLog.length}</div>
          <div class="kpi-hint">Total logged</div>
        </div>
      </div>

      <div class="analytics-grid">
        <div class="analytics-card span-2">
          <h3>Upcoming Follow-Up Workload (Next 14 Days)</h3>
          <div class="analytics-sub">Spot busy days ahead (excludes Closed Won &amp; Closed Lost leads)</div>
          ${renderColumnChart(next14, 'bar-amber', (v) => v)}
        </div>

        <div class="analytics-card">
          <h3>Why We Lost Leads</h3>
          <div class="analytics-sub">Breakdown of Closed - Lost reasons</div>
          ${renderHBarList(lostReasonRows, 'rose', 'No Closed - Lost leads recorded yet.')}
        </div>

        <div class="analytics-card">
          <h3>WhatsApp Follow-Up Activity (Last 14 Days)</h3>
          <div class="analytics-sub">Messages logged per day by your team</div>
          ${renderColumnChart(waLast14, 'bar-green', (v) => v)}
        </div>

        <div class="analytics-card">
          <h3>Lead Status Funnel</h3>
          <div class="analytics-sub">Distribution across stages</div>
          ${renderHBarList(statusRows, '')}
        </div>

        <div class="analytics-card">
          <h3>Active Follow-Up Coverage</h3>
          <div class="analytics-sub">Active leads messaged via WhatsApp vs untouched</div>
          ${renderHBarList([
            { name: 'Messaged via WhatsApp', value: activeContacted, stat: `${activeContacted} (${active.length ? ((activeContacted / active.length) * 100).toFixed(0) : 0}%)` },
            { name: 'Not Messaged Yet', value: activeNever, stat: `${activeNever} (${active.length ? ((activeNever / active.length) * 100).toFixed(0) : 0}%)` },
          ], 'green')}
        </div>

        <div class="analytics-card">
          <h3>Top Chair Models Enquired</h3>
          <div class="analytics-sub">Top 10 models by lead count</div>
          ${renderHBarList(modelRows, 'blue')}
        </div>

        <div class="analytics-card">
          <h3>Top Cities / Locations</h3>
          <div class="analytics-sub">Top 10 cities by lead volume</div>
          ${renderHBarList(cityRows, 'amber')}
        </div>

        <div class="analytics-card span-2">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
            <div>
              <h3>Lost Leads Detail Table</h3>
              <div class="analytics-sub" style="margin:0;">Click any row to review or reopen the lead</div>
            </div>
            <select id="lostReasonFilterSelect" class="select-sm">
              <option value="">All Reasons (${lost.length})</option>
              ${Object.entries(lostReasonMap)
                .map(([r, cnt]) => `<option value="${esc(r)}" ${state.lostReasonFilter === r ? 'selected' : ''}>${esc(r)} (${cnt})</option>`)
                .join('')}
            </select>
          </div>
          ${lostTableHtml}
        </div>

        <div class="analytics-card span-2">
          <h3>Lead Sources Performance</h3>
          <div class="analytics-sub">Volume, wins, and losses per channel</div>
          ${renderHBarList(srcRows, '')}
        </div>
      </div>
    `;

    const rSel = document.getElementById('lostReasonFilterSelect');
    if (rSel) {
      rSel.onchange = (e) => {
        state.lostReasonFilter = e.target.value;
        renderLeadsAnalyticsView();
      };
    }
    document.getElementById('leadsAnalyticsContent').querySelectorAll('[data-analytics-lead]').forEach((row) => {
      row.onclick = () => openLeadDrawer(row.dataset.analyticsLead, [row.dataset.analyticsLead]);
    });
  }

  /* =====================================================================
   * Templates & Activity Log Views
   * ===================================================================== */
  function renderTemplatesView() {
    const sampleLead = state.leads[0] || {
      name: 'Customer',
      model: 'R8',
      city: 'Indore',
      notes: 'Call back',
      next_follow_up_date: getTodayIso(),
    };
    document.getElementById('templatesGrid').innerHTML = state.templates
      .map((t) => {
        const preview = renderTemplate(t.body, sampleLead);
        return `
          <div class="template-card">
            <div class="template-head">
              <div>
                <div class="template-title">${esc(t.name)}</div>
                <div class="template-meta">
                  <span class="tag-pill tag-demo">${esc(t.category || 'General')}</span>
                  <span class="tag-pill">${esc(t.lang || 'Hinglish')}</span>
                </div>
              </div>
            </div>
            <div class="template-body">${esc(preview)}</div>
            <div class="template-actions">
              <button class="btn btn-secondary btn-xs" data-tpl-action="duplicate" data-tpl-id="${esc(t.id)}">Duplicate</button>
              <button class="btn btn-secondary btn-xs" data-tpl-action="edit" data-tpl-id="${esc(t.id)}">Edit</button>
              <button class="btn btn-ghost btn-xs text-rose" data-tpl-action="delete" data-tpl-id="${esc(t.id)}">Delete</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderActivityView() {
    const container = document.getElementById('activityContent');
    if (state.activity.length === 0) {
      container.innerHTML =
        '<div class="empty-state"><div class="empty-icon">&#128337;</div><div class="empty-title">No activity logged yet</div></div>';
      return;
    }

    container.innerHTML = `
      <div class="table-wrap">
        <table class="diff-table">
          <thead>
            <tr>
              <th>When</th><th>Action</th><th>Lead</th><th>Details / Changes</th><th>By</th>
            </tr>
          </thead>
          <tbody>
            ${state.activity
              .map((a) => {
                const changeEntries = a.changes && typeof a.changes === 'object' ? Object.entries(a.changes) : [];
                const changesHtml = changeEntries
                  .map(
                    ([field, pair]) =>
                      `<div><strong>${esc(field)}:</strong> <span class="diff-old">${esc(pair?.old || '(blank)')}</span> &rarr; <span class="diff-new">${esc(pair?.new || '(blank)')}</span></div>`
                  )
                  .join('');
                return `
                  <tr>
                    <td style="white-space:nowrap;color:#667085;">${esc(formatDateTime(a.created_at))}</td>
                    <td><span class="activity-badge act-${esc(a.action)}">${esc(a.action.replace('_', ' '))}</span></td>
                    <td><strong>${esc(a.lead_name || '—')}</strong></td>
                    <td>${esc(a.summary || '')}${changesHtml}</td>
                    <td style="color:#667085;font-size:12px;">${esc(a.actor || '—')}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  /* =====================================================================
   * Lead Drawer (Composer + Edit + Outcomes)
   * ===================================================================== */
  function openLeadDrawer(leadId, queueIds = null) {
    const lead = state.leads.find((l) => l.id === leadId);
    if (!lead) return;

    state.currentLeadId = leadId;
    if (Array.isArray(queueIds)) state.queueIds = queueIds;
    else if (!state.queueIds.includes(leadId)) state.queueIds = [leadId];

    const phoneCounts = computePhoneCounts(state.leads);
    const issues = getLeadIssues(lead, phoneCounts);
    const stage = getEffectiveStage(lead);
    const existingCust = getCustomerForLead(lead.id);
    const idx = state.queueIds.indexOf(leadId);
    const isQueue = state.queueIds.length > 1;

    document.getElementById('drawerKicker').textContent = `${
      lead.legacy_row_number ? 'Legacy #' + lead.legacy_row_number + ' • ' : ''
    }${lead.lead_source || 'Lead'}`;
    document.getElementById('drawerLeadName').textContent = lead.name || '(Unnamed Lead)';
    document.getElementById('queuePosLabel').hidden = !isQueue;
    document.getElementById('queuePosLabel').textContent = `${idx + 1} / ${state.queueIds.length}`;
    document.getElementById('queuePrevBtn').disabled = idx <= 0;
    document.getElementById('queueNextBtn').disabled = idx < 0 || idx >= state.queueIds.length - 1;

    // Outcome banner
    const banner = document.getElementById('drawerOutcomeBanner');
    if (stage === 'won') {
      banner.hidden = false;
      banner.className = 'outcome-banner won';
      banner.innerHTML = `
        <div><strong>&#10003; Closed - Won (Customer)</strong>${
          existingCust ? ` — ${formatINR(existingCust.total_amount)} (${existingCust.total_quantity} unit${existingCust.total_quantity === 1 ? '' : 's'})` : ''
        }</div>
        <button class="btn btn-xs btn-outline-green" id="viewLinkedCustBtn">${existingCust ? 'Edit Sale Record' : 'Add Sale Record'}</button>
      `;
      document.getElementById('viewLinkedCustBtn').onclick = () =>
        openConvertCustomerModal(lead, null, existingCust);
    } else if (stage === 'lost') {
      banner.hidden = false;
      banner.className = 'outcome-banner lost';
      banner.innerHTML = `
        <div><strong>Closed - Lost:</strong> ${esc(lead.lost_reason || 'Unspecified')}${lead.lost_notes ? ' — ' + esc(lead.lost_notes) : ''}</div>
        <button class="btn btn-xs btn-secondary" id="reopenLeadBtn">Reopen as Active</button>
      `;
      document.getElementById('reopenLeadBtn').onclick = async () => {
        if (!confirm('Reopen this lead and bring it back into active follow-ups?')) return;
        const { error } = await sb
          .from('leads')
          .update({
            status: 'Follow-Up Scheduled',
            lifecycle_stage: 'active',
            lost_reason: null,
            lost_notes: null,
            outcome_at: null,
            updated_by: actorName(),
          })
          .eq('id', lead.id);
        if (error) return showToast('Failed to reopen: ' + error.message, 'error');
        await logActivity(lead.id, lead.name, 'updated', 'Reopened lead from Closed - Lost back to Active');
        await loadAllData(false);
        openLeadDrawer(lead.id, state.queueIds);
        showToast('Lead reopened!', 'success');
      };
    } else {
      banner.hidden = true;
    }

    document.getElementById('drawerAlerts').innerHTML = issues
      .map(
        (i) =>
          `<div class="alert-box ${i.severity === 'error' ? 'danger' : ''}"><strong>${
            i.severity === 'error' ? 'Action needed:' : 'Heads up:'
          }</strong> ${esc(i.label)}</div>`
      )
      .join('');

    document.getElementById('drawerMetaStrip').innerHTML = [
      lead.logged_at ? `<span class="meta-chip">Logged: ${esc(lead.logged_at)}</span>` : '',
      lead.city ? `<span class="meta-chip">City: ${esc(lead.city)}</span>` : '',
      lead.model ? `<span class="meta-chip">Model: ${esc(formatModelName(lead.model))}</span>` : '',
      `<span class="meta-chip">Updated: ${esc(formatDateTime(lead.updated_at))}</span>`,
    ]
      .filter(Boolean)
      .join('');

    const tplSelect = document.getElementById('composerTemplate');
    tplSelect.innerHTML = state.templates
      .map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (${esc(t.lang || 'Hinglish')})</option>`)
      .join('');
    const suggestedId = suggestTemplateId(lead);
    tplSelect.value = suggestedId;
    const tpl = state.templates.find((t) => t.id === suggestedId) || state.templates[0];
    document.getElementById('composerMessage').value = tpl ? renderTemplate(tpl.body, lead) : '';
    updateCharCount();

    const phoneOk = isValidPhone(lead.phone);
    document.getElementById('sendWaBtn').disabled = !phoneOk;
    document.getElementById('sendWaAltBtn').disabled = !phoneOk;
    updateModeToggle();
    updateSentButton(lead.id);

    document.getElementById('editName').value = lead.name || '';
    document.getElementById('editPhone').value = lead.phone || '';
    document.getElementById('editCity').value = lead.city || '';
    document.getElementById('editModel').value = lead.model || '';
    document.getElementById('editNextDate').value = lead.next_follow_up_date || '';
    document.getElementById('editBranch').value = lead.branch || '';
    document.getElementById('editSalesPerson').value = lead.sales_person || '';
    document.getElementById('editSource').value = lead.lead_source || '';
    document.getElementById('editNotes').value = lead.notes || '';

    const statusSelect = document.getElementById('editStatus');
    const opts = new Set(['', ...STANDARD_STATUSES]);
    if (lead.status) opts.add(lead.status);
    statusSelect.innerHTML = [...opts]
      .map((s) => `<option value="${esc(s)}">${s ? esc(s) : '(Blank)'}</option>`)
      .join('');
    statusSelect.value = lead.status || '';

    document.getElementById('quickWinBtn').hidden = stage === 'won';
    document.getElementById('quickLoseBtn').hidden = stage === 'lost';

    document.getElementById('drawerBackdrop').hidden = false;
    const drawer = document.getElementById('leadDrawer');
    drawer.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => drawer.classList.add('open'));
  }

  function closeLeadDrawer() {
    const drawer = document.getElementById('leadDrawer');
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    document.getElementById('drawerBackdrop').hidden = true;
    state.currentLeadId = null;
  }

  function updateCharCount() {
    document.getElementById('charCount').textContent = `${document.getElementById('composerMessage').value.length} chars`;
  }

  function updateSentButton(leadId) {
    const entries = getSentForLead(leadId);
    const sentToday = getSentTodayForLead(leadId);
    const btn = document.getElementById('toggleSentBtn');
    const box = document.getElementById('sentHistoryBox');

    btn.textContent = sentToday.length > 0 ? '✓ Sent Today' : 'Mark as Sent';
    btn.classList.toggle('is-sent', sentToday.length > 0);

    if (entries.length > 0) {
      const latest = entries[0];
      box.hidden = false;
      box.innerHTML = `<strong>&#10003; Logged ${entries.length} message${entries.length > 1 ? 's' : ''}:</strong> Last at ${esc(
        formatDateTime(latest.sent_at)
      )}${latest.template_name ? ` using <em>${esc(latest.template_name)}</em>` : ''}`;
    } else {
      box.hidden = true;
    }
  }

  async function triggerWhatsAppSend(mode) {
    const lead = state.leads.find((l) => l.id === state.currentLeadId);
    if (!lead) return;
    if (!isValidPhone(lead.phone)) return showToast('Fix the phone number (10 digits) first.', 'error');
    const msg = document.getElementById('composerMessage').value.trim();
    openWaLink(buildWaUrl(lead.phone, msg, mode), mode);

    if (state.settings.auto_mark_sent) {
      const tplId = document.getElementById('composerTemplate').value || null;
      const tpl = state.templates.find((t) => t.id === tplId);
      const tplName = tpl ? tpl.name : 'Custom message';
      const { data, error } = await sb
        .from('wa_sent_log')
        .insert({
          lead_id: lead.id,
          template_id: tplId,
          template_name: tplName,
          mode,
          sent_by: actorName(),
        })
        .select()
        .single();
      if (!error && data) {
        state.sentLog.unshift(data);
        await logActivity(lead.id, lead.name, 'whatsapp_sent', `Sent WhatsApp (${tplName}) via ${mode}`);
        updateSentButton(lead.id);
        renderAll();
      }
    }
    showToast(`Opened WhatsApp for ${lead.name || lead.phone}`, 'success');
  }

  function readDrawerEdits() {
    const phone = document.getElementById('editPhone').value.trim();
    return {
      name: document.getElementById('editName').value.trim(),
      phone,
      phone_normalized: normalizePhone10(phone) || null,
      city: document.getElementById('editCity').value.trim(),
      model: document.getElementById('editModel').value.trim(),
      status: document.getElementById('editStatus').value.trim(),
      next_follow_up_date: document.getElementById('editNextDate').value.trim() || null,
      branch: document.getElementById('editBranch').value.trim(),
      sales_person: document.getElementById('editSalesPerson').value.trim(),
      lead_source: document.getElementById('editSource').value.trim(),
      notes: document.getElementById('editNotes').value.trim(),
    };
  }

  async function saveCurrentLeadForm(advance = false) {
    const lead = state.leads.find((l) => l.id === state.currentLeadId);
    if (!lead) return;

    const updated = readDrawerEdits();
    const prevStage = getEffectiveStage(lead);

    // Trigger Closed - Lost Reason Modal automatically!
    if (updated.status === 'Closed - Lost' && prevStage !== 'lost') {
      openLostReasonModal(lead, updated);
      return;
    }

    // Trigger Convert to Customer Modal automatically!
    if (updated.status === 'Closed - Won' && prevStage !== 'won') {
      openConvertCustomerModal(lead, updated, getCustomerForLead(lead.id));
      return;
    }

    const patch = {
      ...updated,
      updated_by: actorName(),
    };
    const labels = {
      name: 'Name',
      phone: 'Phone',
      city: 'City',
      model: 'Model',
      status: 'Status',
      next_follow_up_date: 'Follow-Up Date',
      branch: 'Branch',
      sales_person: 'Sales Person',
      lead_source: 'Source',
      notes: 'Notes',
    };
    const changes = {};
    for (const [k, label] of Object.entries(labels)) {
      const oldV = lead[k] ?? '';
      const newV = updated[k] ?? '';
      if (oldV !== newV) {
        changes[label] = {
          old: k === 'next_follow_up_date' ? formatDisplayDate(oldV) : String(oldV),
          new: k === 'next_follow_up_date' ? formatDisplayDate(newV) : String(newV),
        };
      }
    }

    if (Object.keys(changes).length === 0) {
      if (advance) {
        const idx = state.queueIds.indexOf(lead.id);
        if (idx >= 0 && idx < state.queueIds.length - 1) return openLeadDrawer(state.queueIds[idx + 1], state.queueIds);
      }
      return showToast('No changes to save.');
    }

    setSyncState('syncing', 'Saving…');
    const { data, error } = await sb.from('leads').update(patch).eq('id', lead.id).select().single();
    if (error) {
      setSyncState('offline', 'Save failed');
      return showToast('Error saving lead: ' + error.message, 'error');
    }

    const idxLocal = state.leads.findIndex((l) => l.id === lead.id);
    if (idxLocal >= 0) state.leads[idxLocal] = data;
    await logActivity(lead.id, data.name, 'updated', '', changes);
    setSyncState('online', `Live • ${state.leads.length} leads`);
    renderAll();
    showToast('Saved to cloud!', 'success');

    if (advance) {
      const idx = state.queueIds.indexOf(lead.id);
      if (idx >= 0 && idx < state.queueIds.length - 1) openLeadDrawer(state.queueIds[idx + 1], state.queueIds);
      else {
        showToast('Reached end of queue!');
        openLeadDrawer(lead.id, state.queueIds);
      }
    } else {
      openLeadDrawer(lead.id, state.queueIds);
    }
  }

  async function deleteCurrentLead() {
    const lead = state.leads.find((l) => l.id === state.currentLeadId);
    if (!lead) return;
    if (!confirm(`Permanently delete lead "${lead.name || lead.phone}" from the cloud database?`)) return;

    const { error } = await sb.from('leads').delete().eq('id', lead.id);
    if (error) return showToast('Delete failed: ' + error.message, 'error');
    await logActivity(null, lead.name, 'deleted', `Deleted lead (${lead.phone})`);
    state.leads = state.leads.filter((l) => l.id !== lead.id);
    closeLeadDrawer();
    renderAll();
    showToast('Lead deleted.');
  }

  /* =====================================================================
   * Modals (Generic, Templates, Add Lead, Settings, Export/Import)
   * ===================================================================== */
  function openModal(title, bodyHtml, footerHtml, wide = false) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modalFooter').innerHTML = footerHtml || '';
    document.getElementById('modalDialog').classList.toggle('modal-wide', wide);
    document.getElementById('modalBackdrop').hidden = false;
  }

  function closeModal() {
    document.getElementById('modalBackdrop').hidden = true;
    document.getElementById('modalDialog').classList.remove('modal-wide');
  }

  function openTemplateModal(tplId = null) {
    const existing = tplId ? state.templates.find((t) => t.id === tplId) : null;
    openModal(
      existing ? 'Edit Template' : 'New WhatsApp Template',
      `
        <div class="form-row"><label class="field-label">Template Name</label><input type="text" id="mTplName" value="${esc(existing?.name || '')}" /></div>
        <div class="form-grid-2">
          <div class="form-row"><label class="field-label">Category</label><input type="text" id="mTplCat" value="${esc(existing?.category || 'Follow-Up')}" /></div>
          <div class="form-row">
            <label class="field-label">Language</label>
            <select id="mTplLang" class="select-full">
              ${['Hinglish', 'English', 'Hindi'].map((l) => `<option ${existing?.lang === l ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-row"><label class="field-label">Message Body</label><textarea id="mTplBody" rows="7">${esc(existing?.body || '')}</textarea></div>
        <div class="panel-sub">Placeholders: <code>{{name}}</code> <code>{{model}}</code> <code>{{city}}</code> <code>{{date}}</code> <code>{{notes}}</code> <code>{{sender}}</code> <code>{{company}}</code> <code>{{showroom}}</code></div>
      `,
      `
        <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
        <button class="btn btn-primary" id="mTplSaveBtn">Save Template</button>
      `
    );

    document.getElementById('mTplSaveBtn').onclick = async () => {
      const name = document.getElementById('mTplName').value.trim();
      const body = document.getElementById('mTplBody').value.trim();
      if (!name || !body) return showToast('Template name and body are required.', 'error');
      const payload = {
        id: existing?.id || 'tpl_' + Date.now(),
        name,
        category: document.getElementById('mTplCat').value.trim() || 'General',
        lang: document.getElementById('mTplLang').value,
        body,
        sort_order: existing?.sort_order ?? state.templates.length + 1,
      };
      const { error } = await sb.from('wa_templates').upsert(payload);
      if (error) return showToast('Error saving template: ' + error.message, 'error');
      closeModal();
      await loadAllData(false);
      showToast('Template saved to cloud!', 'success');
    };
  }

  function openAddLeadModal() {
    openModal(
      'Add New Lead (Saves to Cloud)',
      `
        <div class="form-grid-2">
          <div class="form-row"><label class="field-label">Customer Name *</label><input type="text" id="mLeadName" /></div>
          <div class="form-row"><label class="field-label">Phone Number *</label><input type="tel" id="mLeadPhone" placeholder="10 digits" /></div>
          <div class="form-row"><label class="field-label">City</label><input type="text" id="mLeadCity" list="dlCities" /></div>
          <div class="form-row"><label class="field-label">Chair Model</label><input type="text" id="mLeadModel" list="dlModels" placeholder="e.g. R8, Q7" /></div>
          <div class="form-row"><label class="field-label">Next Follow-Up Date</label><input type="date" id="mLeadDate" value="${getTodayIso()}" /></div>
          <div class="form-row">
            <label class="field-label">Status</label>
            <select id="mLeadStatus" class="select-full">
              ${STANDARD_STATUSES.filter((s) => !s.startsWith('Closed')).map((s) => `<option>${esc(s)}</option>`).join('')}
            </select>
          </div>
          <div class="form-row"><label class="field-label">Lead Source</label><input type="text" id="mLeadSource" list="dlSources" value="WhatsApp / Meta Ads" /></div>
          <div class="form-row"><label class="field-label">Sales Person</label><input type="text" id="mLeadSales" list="dlSalesPersons" /></div>
        </div>
        <div class="form-row"><label class="field-label">Notes / Remarks</label><textarea id="mLeadNotes" rows="3"></textarea></div>
      `,
      `
        <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
        <button class="btn btn-primary" id="mLeadSaveBtn">Add Lead</button>
      `
    );

    document.getElementById('mLeadSaveBtn').onclick = async () => {
      const name = document.getElementById('mLeadName').value.trim();
      const phone = document.getElementById('mLeadPhone').value.trim();
      if (!name || !phone) return showToast('Name and phone are required.', 'error');
      const payload = {
        logged_at: new Date().toLocaleString('en-IN'),
        name,
        phone,
        phone_normalized: normalizePhone10(phone) || null,
        city: document.getElementById('mLeadCity').value.trim(),
        model: document.getElementById('mLeadModel').value.trim(),
        next_follow_up_date: document.getElementById('mLeadDate').value.trim() || null,
        status: document.getElementById('mLeadStatus').value,
        lifecycle_stage: 'active',
        lead_source: document.getElementById('mLeadSource').value.trim(),
        sales_person: document.getElementById('mLeadSales').value.trim(),
        branch: '',
        notes: document.getElementById('mLeadNotes').value.trim(),
        updated_by: actorName(),
      };
      const { data, error } = await sb.from('leads').insert(payload).select().single();
      if (error) return showToast('Failed to add lead: ' + error.message, 'error');
      await logActivity(data.id, data.name, 'created', `New lead added (${data.phone}, ${data.model || '-'})`);
      closeModal();
      await loadAllData(false);
      showToast('Lead added & synced to cloud!', 'success');
    };
  }

  function openSettingsModal() {
    const s = state.settings;
    openModal(
      'Workspace Settings (Synced to Cloud)',
      `
        <div class="form-grid-2">
          <div class="form-row"><label class="field-label">Sender Name</label><input type="text" id="setSender" value="${esc(s.sender_name)}" /></div>
          <div class="form-row"><label class="field-label">Company Name</label><input type="text" id="setCompany" value="${esc(s.company_name)}" /></div>
        </div>
        <div class="form-row"><label class="field-label">Showroom Address / Info</label><input type="text" id="setShowroom" value="${esc(s.showroom_info)}" /></div>
        <div class="form-grid-2">
          <div class="form-row"><label class="field-label">Fallback Greeting (for "xyz" names)</label><input type="text" id="setFallback" value="${esc(s.fallback_greeting)}" /></div>
          <div class="form-row"><label class="field-label">Default Country Code</label><input type="text" id="setCC" value="${esc(s.country_code)}" /></div>
        </div>
        <div class="form-row">
          <label class="field-label">Default WhatsApp Open Mode</label>
          <select id="setMode" class="select-full">
            <option value="desktop" ${s.wa_mode === 'desktop' ? 'selected' : ''}>WhatsApp Desktop App (whatsapp://send)</option>
            <option value="web" ${s.wa_mode === 'web' ? 'selected' : ''}>WhatsApp Web Link (https://wa.me/...)</option>
          </select>
        </div>
        <div class="form-row">
          <label class="checkbox-pill">
            <input type="checkbox" id="setAutoMark" ${s.auto_mark_sent ? 'checked' : ''} />
            <span>Automatically mark lead as "Sent Today" when opening WhatsApp</span>
          </label>
        </div>
      `,
      `
        <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
        <button class="btn btn-primary" id="saveSettingsBtn">Save Settings</button>
      `
    );

    document.getElementById('saveSettingsBtn').onclick = async () => {
      const payload = {
        id: 1,
        sender_name: document.getElementById('setSender').value.trim() || DEFAULT_SETTINGS.sender_name,
        company_name: document.getElementById('setCompany').value.trim() || DEFAULT_SETTINGS.company_name,
        showroom_info: document.getElementById('setShowroom').value.trim() || DEFAULT_SETTINGS.showroom_info,
        fallback_greeting: document.getElementById('setFallback').value.trim() || "Sir/Ma'am",
        country_code: cleanDigits(document.getElementById('setCC').value) || '91',
        wa_mode: document.getElementById('setMode').value,
        auto_mark_sent: document.getElementById('setAutoMark').checked,
      };
      const { error } = await sb.from('app_settings').upsert(payload);
      if (error) return showToast('Failed to save settings: ' + error.message, 'error');
      state.settings = payload;
      closeModal();
      renderAll();
      showToast('Settings synced to cloud!', 'success');
    };
  }

  /* =====================================================================
   * Export & Import CSV
   * ===================================================================== */
  function downloadBlob(content, filename, mime) {
    const blob = new Blob(['\uFEFF' + content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function csvEsc(v) {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function exportCsvFile() {
    const headers = [
      'Logged At', 'Customer Full Name', 'Phone Number', 'City / Location', 'Chair Model Interested',
      'Next Follow-Up Date', 'Follow-Up Status', 'Lifecycle Stage', 'Lost Reason', 'Lost Notes',
      'Customer Remarks', 'Branch', 'Sales Person', 'Lead Source', 'Last Messaged',
    ];
    const rows = [headers.join(',')];
    for (const l of state.leads) {
      const sent = getSentForLead(l.id);
      rows.push([
        l.logged_at, l.name, l.phone, l.city, l.model,
        l.next_follow_up_date ? formatDisplayDate(l.next_follow_up_date) : '',
        l.status, getEffectiveStage(l), l.lost_reason || '', l.lost_notes || '',
        l.notes, l.branch, l.sales_person, l.lead_source, sent.length ? formatDateTime(sent[0].sent_at) : '',
      ].map(csvEsc).join(','));
    }
    downloadBlob(rows.join('\r\n'), `amty-leads-backup-${getTodayIso()}.csv`, 'text/csv;charset=utf-8;');
    showToast('Leads CSV downloaded!', 'success');
  }

  function exportCustomersCsvFile() {
    const headers = [
      'Sale Date', 'Customer Name', 'Phone', 'City', 'Branch', 'Sales Person',
      'Models Sold', 'Total Quantity', 'Total Amount (INR)', 'Notes', 'From Lead',
    ];
    const rows = [headers.join(',')];
    for (const c of state.customers) {
      const items = getItemsForCustomer(c.id).map((i) => `${i.quantity}x ${i.model_name}`).join('; ');
      rows.push([
        formatDisplayDate(c.sale_date), c.customer_name, c.phone, c.city, c.branch,
        c.sales_person, items, c.total_quantity, c.total_amount, c.notes, c.lead_id ? 'Yes' : 'Direct',
      ].map(csvEsc).join(','));
    }
    downloadBlob(rows.join('\r\n'), `amty-customers-sales-${getTodayIso()}.csv`, 'text/csv;charset=utf-8;');
    showToast('Customers Sales CSV downloaded!', 'success');
  }

  function openExportModal() {
    openModal(
      'Export Cloud Backup',
      `<p style="margin-top:0;font-size:13px;color:#475467;">
        Live in Supabase: <strong>${state.leads.length} leads</strong>, <strong>${state.customers.length} customers</strong>, <strong>${state.templates.length} templates</strong>.
      </p>`,
      `
        <button class="btn btn-secondary" id="expCustCsvBtn">Customers CSV</button>
        <button class="btn btn-secondary" id="expJsonBtn">Full JSON Backup</button>
        <button class="btn btn-primary" id="expCsvBtn">Leads CSV</button>
      `
    );
    document.getElementById('expCsvBtn').onclick = () => exportCsvFile();
    document.getElementById('expCustCsvBtn').onclick = () => exportCustomersCsvFile();
    document.getElementById('expJsonBtn').onclick = () => {
      const backup = {
        exportedAt: new Date().toISOString(),
        leads: state.leads,
        customers: state.customers,
        customerItems: state.customerItems,
        templates: state.templates,
        sentLog: state.sentLog,
        settings: state.settings,
      };
      downloadBlob(JSON.stringify(backup, null, 2), `amty-cloud-backup-${getTodayIso()}.json`, 'application/json');
      showToast('JSON backup downloaded!', 'success');
    };
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else cell += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(cell.trim()); cell = ''; }
        else if (ch === '\n' || ch === '\r') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(cell.trim());
          if (row.some((c) => c !== '')) rows.push(row);
          row = []; cell = '';
        } else cell += ch;
      }
    }
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
    return rows;
  }

  function handleCsvFile(file) {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const rows = parseCsv(String(e.target.result || ''));
      if (rows.length < 2) return showToast('CSV appears empty or invalid.', 'error');
      const headers = rows[0].map((h) => h.toLowerCase());
      const findCol = (patterns, fallback) => {
        const idx = headers.findIndex((h) => patterns.some((p) => h.includes(p)));
        return idx >= 0 ? idx : fallback;
      };
      const cTs = findCol(['timestamp', 'logged'], 0);
      const cName = findCol(['name', 'customer'], 1);
      const cPhone = findCol(['phone', 'mobile', 'whatsapp', 'number'], 2);
      const cCity = findCol(['city', 'location'], 3);
      const cModel = findCol(['model', 'chair'], 4);
      const cDate = findCol(['follow-up date', 'next follow', 'date'], 5);
      const cStatus = findCol(['status'], 6);
      const cNotes = findCol(['remark', 'note', 'discussion'], 7);
      const cBranch = findCol(['branch'], 8);
      const cSales = findCol(['sales person', 'owner', 'assigned'], 9);
      const cSource = findCol(['source'], 10);

      const batch = [];
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const name = r[cName] || '';
        const phone = r[cPhone] || '';
        if (!name && !phone) continue;
        const rawDate = r[cDate] || '';
        let nextIso = null;
        const m = rawDate.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
        if (m) nextIso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        else if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) nextIso = rawDate;
        batch.push({
          logged_at: r[cTs] || '',
          name,
          phone,
          phone_normalized: normalizePhone10(phone) || null,
          city: r[cCity] || '',
          model: r[cModel] || '',
          next_follow_up_date: nextIso,
          status: r[cStatus] || 'Follow-Up Scheduled',
          lifecycle_stage: 'active',
          notes: r[cNotes] || '',
          branch: r[cBranch] || '',
          sales_person: r[cSales] || '',
          lead_source: r[cSource] || 'CSV Import',
          updated_by: actorName(),
        });
      }
      if (batch.length === 0) return showToast('No lead rows found in CSV.', 'error');
      if (!confirm(`Append ${batch.length} new leads from "${file.name}" into your cloud database?`)) return;
      const { error } = await sb.from('leads').insert(batch);
      if (error) return showToast('Import failed: ' + error.message, 'error');
      await logActivity(null, '', 'imported', `Imported ${batch.length} leads from ${file.name}`);
      await loadAllData(false);
      showToast(`Imported ${batch.length} leads to cloud!`, 'success');
    };
    reader.readAsText(file);
  }

  /* =====================================================================
   * Clipboard & Toast
   * ===================================================================== */
  function copyText(text, successMsg = 'Copied!') {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => showToast(successMsg, 'success'),
        () => fallbackCopy(text, successMsg)
      );
    } else fallbackCopy(text, successMsg);
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(successMsg, 'success');
  }

  function showToast(msg, type = '') {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s';
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  /* =====================================================================
   * Auth UI Flow
   * ===================================================================== */
  function showAuthScreen(errorMsg = '') {
    document.getElementById('authScreen').hidden = false;
    document.getElementById('appShell').hidden = true;
    const errEl = document.getElementById('authError');
    errEl.textContent = errorMsg;
    errEl.hidden = !errorMsg;
  }

  function showAppShell() {
    document.getElementById('authScreen').hidden = true;
    document.getElementById('appShell').hidden = false;
  }

  async function onSignedIn(user) {
    state.user = user;
    showAppShell();
    await loadAllData(false);
    startRealtime();
  }

  function onSignedOut() {
    stopRealtime();
    state.user = null;
    state.leads = [];
    state.customers = [];
    state.customerItems = [];
    state.templates = [];
    state.sentLog = [];
    state.activity = [];
    state.hasPickedInitialView = false;
    closeLeadDrawer();
    showAuthScreen();
  }

  /* =====================================================================
   * Events
   * ===================================================================== */
  function navigateTo(viewName, pushHash = true) {
    if (!VIEW_TITLES[viewName]) return;
    state.activeView = viewName;
    if (pushHash && window.location.hash !== '#' + viewName) {
      window.location.hash = '#' + viewName;
    }
    document.getElementById('sidebar')?.classList.remove('open');
    renderAll();
    window.scrollTo({ top: 0 });
  }

  function bindEvents() {
    window.addEventListener('hashchange', () => {
      const hv = window.location.hash.replace(/^#/, '');
      if (hv && VIEW_TITLES[hv] && hv !== state.activeView && state.user) {
        navigateTo(hv, false);
      }
    });
    window.addEventListener('resize', () => {
      updateStickyOffsets();
      syncTopScrollbars();
    });
    const backBtn = document.getElementById('backToTopBtn');
    if (backBtn) {
      window.addEventListener('scroll', () => {
        backBtn.hidden = window.scrollY < 320;
      }, { passive: true });
      backBtn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('loginEmail').value.trim();
      const password = document.getElementById('loginPassword').value;
      const btn = document.getElementById('loginSubmitBtn');
      const errEl = document.getElementById('authError');
      btn.disabled = true;
      btn.textContent = 'Signing in…';
      errEl.hidden = true;
      const { error } = await sb.auth.signInWithPassword({ email, password });
      btn.disabled = false;
      btn.textContent = 'Sign In';
      if (error) {
        errEl.textContent = error.message;
        errEl.hidden = false;
      }
    });

    document.getElementById('signOutBtn').addEventListener('click', async () => sb.auth.signOut());

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => navigateTo(btn.dataset.view));
    });

    document.querySelectorAll('.kpi-card[data-jump]').forEach((card) => {
      card.addEventListener('click', () => navigateTo(card.dataset.jump));
    });

    document.getElementById('menuBtn').addEventListener('click', () => document.getElementById('sidebar').classList.add('open'));
    document.getElementById('sidebarCloseBtn').addEventListener('click', () => document.getElementById('sidebar').classList.remove('open'));

    document.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.dataset.mode;
        state.settings.wa_mode = mode;
        updateModeToggle();
        await sb.from('app_settings').update({ wa_mode: mode }).eq('id', 1);
        showToast(mode === 'desktop' ? 'WhatsApp mode: Desktop App' : 'WhatsApp mode: Web Link');
      });
    });

    document.getElementById('refreshBtn').addEventListener('click', () => loadAllData(true));
    document.getElementById('refreshActivityBtn').addEventListener('click', () => loadAllData(true));
    document.getElementById('addLeadBtn').addEventListener('click', openAddLeadModal);
    document.getElementById('importCsvBtn').addEventListener('click', () => document.getElementById('csvFileInput').click());
    document.getElementById('csvFileInput').addEventListener('change', (e) => {
      if (e.target.files?.[0]) handleCsvFile(e.target.files[0]);
      e.target.value = '';
    });
    document.getElementById('exportBtn').addEventListener('click', openExportModal);
    document.getElementById('settingsBtn').addEventListener('click', openSettingsModal);

    // Leads filters
    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('searchClearBtn').addEventListener('click', () => {
      state.search = ''; document.getElementById('searchInput').value = ''; renderAll();
    });
    document.getElementById('filterStage').addEventListener('change', (e) => { state.filterStage = e.target.value; renderAll(); });
    document.getElementById('filterStatus').addEventListener('change', (e) => { state.filterStatus = e.target.value; renderAll(); });
    document.getElementById('filterModel').addEventListener('change', (e) => { state.filterModel = e.target.value; renderAll(); });
    document.getElementById('filterSource').addEventListener('change', (e) => { state.filterSource = e.target.value; renderAll(); });
    document.getElementById('sortBy').addEventListener('change', (e) => { state.sortBy = e.target.value; renderAll(); });
    document.getElementById('hideSentToday').addEventListener('change', (e) => { state.hideSentToday = e.target.checked; renderAll(); });
    document.getElementById('resetFiltersBtn').addEventListener('click', () => {
      state.search = ''; state.filterStage = ''; state.filterStatus = ''; state.filterModel = '';
      state.filterSource = ''; state.filterPriority = ''; state.hideSentToday = false;
      document.getElementById('searchInput').value = '';
      document.getElementById('filterStage').value = '';
      document.getElementById('hideSentToday').checked = false;
      document.querySelectorAll('.filter-chip').forEach((c) => c.classList.toggle('active', !c.dataset.priority));
      renderAll();
    });
    document.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.filterPriority = chip.dataset.priority || '';
        document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        renderAll();
      });
    });

    document.getElementById('startQueueBtn').addEventListener('click', () => {
      const list = applyFilters(getViewLeads(state.leads, state.activeView));
      if (list.length > 0) openLeadDrawer(list[0].id, list.map((l) => l.id));
    });

    document.getElementById('leadsTableBody').addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-id]');
      if (!row) return;
      const list = applyFilters(getViewLeads(state.leads, state.activeView)).map((l) => l.id);
      openLeadDrawer(row.dataset.id, list);
    });

    // Sales & Customers controls
    document.getElementById('addCustomerBtn').addEventListener('click', () => openConvertCustomerModal(null, null, null));
    document.getElementById('exportCustomersCsvBtn').addEventListener('click', exportCustomersCsvFile);
    document.getElementById('jumpToSalesAnalyticsBtn').addEventListener('click', () => navigateTo('sales-analytics'));
    document.getElementById('jumpToCustomersBtn').addEventListener('click', () => navigateTo('sales'));

    document.getElementById('custSearchInput').addEventListener('input', (e) => { state.custSearch = e.target.value; renderSalesCustomersView(); requestAnimationFrame(syncTopScrollbars); });
    document.getElementById('custFilterYear').addEventListener('change', (e) => {
      state.custFilterYear = e.target.value;
      // If current month has no sales in the newly picked year, auto-switch month to All Months
      if (state.custFilterMonth) {
        const hasMatch = state.customers.some(
          (c) =>
            (!state.custFilterYear || (c.sale_date || '').startsWith(state.custFilterYear)) &&
            (c.sale_date || '').slice(5, 7) === state.custFilterMonth
        );
        if (!hasMatch) {
          state.custFilterMonth = '';
          document.getElementById('custFilterMonth').value = '';
        }
      }
      renderSalesCustomersView();
      requestAnimationFrame(syncTopScrollbars);
    });
    document.getElementById('custFilterMonth').addEventListener('change', (e) => { state.custFilterMonth = e.target.value; renderSalesCustomersView(); requestAnimationFrame(syncTopScrollbars); });
    document.getElementById('custFilterCity').addEventListener('change', (e) => { state.custFilterCity = e.target.value; renderSalesCustomersView(); requestAnimationFrame(syncTopScrollbars); });
    document.getElementById('custFilterModel').addEventListener('change', (e) => { state.custFilterModel = e.target.value; renderSalesCustomersView(); requestAnimationFrame(syncTopScrollbars); });
    document.getElementById('custSortBy').addEventListener('change', (e) => { state.custSortBy = e.target.value; renderSalesCustomersView(); requestAnimationFrame(syncTopScrollbars); });

    document.getElementById('customersTableBody').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-cust-action]');
      const row = e.target.closest('tr[data-cust-id]');
      if (!row) return;
      const cust = state.customers.find((c) => c.id === row.dataset.custId);
      if (!cust) return;
      const action = btn?.dataset.custAction || 'edit';
      if (action === 'review') {
        openGoogleReviewModal(cust);
      } else if (action === 'wa') {
        const msg = `Namaste ${cust.customer_name} ji! Thank you for choosing ${state.settings.company_name}. Let us know if you need any support with your massage chair! 🙏`;
        openWaLink(buildWaUrl(cust.phone, msg, state.settings.wa_mode), state.settings.wa_mode);
      } else if (action === 'delete') {
        if (!confirm(`Delete customer record "${cust.customer_name}" (${formatINR(cust.total_amount)})?`)) return;
        const { error } = await sb.from('customers').delete().eq('id', cust.id);
        if (error) return showToast('Delete failed: ' + error.message, 'error');
        await logActivity(cust.lead_id || null, cust.customer_name, 'deleted', `Deleted customer sale (${formatINR(cust.total_amount)})`);
        await loadAllData(false);
        showToast('Customer record deleted.');
      } else {
        openConvertCustomerModal(null, null, cust);
      }
    });

    // Analytics filters
    document.getElementById('salesPeriodFilter').addEventListener('change', (e) => { state.salesPeriod = e.target.value; renderSalesAnalyticsView(); });
    document.getElementById('salesYearPicker').addEventListener('change', (e) => { state.salesYear = e.target.value; renderSalesAnalyticsView(); });
    document.getElementById('salesPersonFilter')?.addEventListener('change', (e) => { state.salesPersonFilter = e.target.value; renderSalesAnalyticsView(); });
    document.getElementById('leadsPeriodFilter').addEventListener('change', (e) => { state.leadsPeriod = e.target.value; renderLeadsAnalyticsView(); });

    // Templates actions
    document.getElementById('newTemplateBtn').addEventListener('click', () => openTemplateModal(null));
    document.getElementById('templatesGrid').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-tpl-action]');
      if (!btn) return;
      const id = btn.dataset.tplId;
      const action = btn.dataset.tplAction;
      const tpl = state.templates.find((t) => t.id === id);
      if (!tpl) return;
      if (action === 'edit') openTemplateModal(id);
      else if (action === 'duplicate') {
        await sb.from('wa_templates').insert({
          id: 'tpl_' + Date.now(), name: tpl.name + ' (Copy)', category: tpl.category,
          lang: tpl.lang, body: tpl.body, sort_order: state.templates.length + 1,
        });
        await loadAllData(false);
        showToast('Template duplicated!', 'success');
      } else if (action === 'delete') {
        if (state.templates.length <= 1) return showToast('Keep at least one template.', 'error');
        if (!confirm(`Delete template "${tpl.name}"?`)) return;
        await sb.from('wa_templates').delete().eq('id', id);
        await loadAllData(false);
        showToast('Template deleted.');
      }
    });

    // Guided Cleanup click handlers!
    document.getElementById('healthGrid').addEventListener('click', (e) => {
      const item = e.target.closest('[data-fix-type]');
      if (!item) return;
      const fixType = item.dataset.fixType;
      if (fixType === 'duplicate') openDuplicateFixModal(item.dataset.fixPhone);
      else openSingleCleanupModal(fixType, item.dataset.fixLead);
    });

    // Drawer controls
    document.getElementById('drawerCloseBtn').addEventListener('click', closeLeadDrawer);
    document.getElementById('drawerBackdrop').addEventListener('click', closeLeadDrawer);
    document.getElementById('queuePrevBtn').addEventListener('click', () => {
      const idx = state.queueIds.indexOf(state.currentLeadId);
      if (idx > 0) openLeadDrawer(state.queueIds[idx - 1], state.queueIds);
    });
    document.getElementById('queueNextBtn').addEventListener('click', () => {
      const idx = state.queueIds.indexOf(state.currentLeadId);
      if (idx >= 0 && idx < state.queueIds.length - 1) openLeadDrawer(state.queueIds[idx + 1], state.queueIds);
    });

    document.getElementById('composerTemplate').addEventListener('change', (e) => {
      const lead = state.leads.find((l) => l.id === state.currentLeadId);
      const tpl = state.templates.find((t) => t.id === e.target.value);
      if (lead && tpl) {
        document.getElementById('composerMessage').value = renderTemplate(tpl.body, lead);
        updateCharCount();
      }
    });
    document.getElementById('composerMessage').addEventListener('input', updateCharCount);

    document.querySelectorAll('.mini-chip[data-insert]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const ta = document.getElementById('composerMessage');
        const lead = state.leads.find((l) => l.id === state.currentLeadId);
        const val = lead ? renderTemplate(chip.dataset.insert, lead) : chip.dataset.insert;
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        ta.value = ta.value.slice(0, start) + val + ta.value.slice(end);
        ta.focus();
        ta.selectionStart = ta.selectionEnd = start + val.length;
        updateCharCount();
      });
    });

    document.getElementById('sendWaBtn').addEventListener('click', () => triggerWhatsAppSend(state.settings.wa_mode));
    document.getElementById('sendWaAltBtn').addEventListener('click', () => {
      triggerWhatsAppSend(state.settings.wa_mode === 'desktop' ? 'web' : 'desktop');
    });
    document.getElementById('copyMsgBtn').addEventListener('click', () => copyText(document.getElementById('composerMessage').value, 'Message copied!'));
    document.getElementById('copyPhoneBtn').addEventListener('click', () => {
      const lead = state.leads.find((l) => l.id === state.currentLeadId);
      if (lead) copyText(lead.phone, `Copied ${lead.phone}`);
    });
    document.getElementById('toggleSentBtn').addEventListener('click', async () => {
      const lead = state.leads.find((l) => l.id === state.currentLeadId);
      if (!lead) return;
      const todayRows = getSentTodayForLead(lead.id);
      if (todayRows.length > 0) {
        const ids = todayRows.map((r) => r.id);
        await sb.from('wa_sent_log').delete().in('id', ids);
        state.sentLog = state.sentLog.filter((r) => !ids.includes(r.id));
        showToast('Unmarked sent for today.');
      } else {
        const { data } = await sb
          .from('wa_sent_log')
          .insert({ lead_id: lead.id, template_name: 'Manual mark', mode: 'manual', sent_by: actorName() })
          .select()
          .single();
        if (data) {
          state.sentLog.unshift(data);
          await logActivity(lead.id, lead.name, 'whatsapp_sent', 'Marked as Sent Today manually');
        }
        showToast('Marked as Sent Today!', 'success');
      }
      updateSentButton(lead.id);
      renderAll();
    });

    document.querySelectorAll('.mini-chip[data-days]').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.getElementById('editNextDate').value = addDaysIso(getTodayIso(), Number(chip.dataset.days));
      });
    });
    document.querySelectorAll('.mini-chip[data-note]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const ta = document.getElementById('editNotes');
        const tag = `${chip.dataset.note} (${formatDisplayDate(getTodayIso())})`;
        ta.value = ta.value.trim() ? `${ta.value.trim()} | ${tag}` : tag;
      });
    });

    // Quick Outcome buttons in drawer
    document.getElementById('quickWinBtn').addEventListener('click', () => {
      const lead = state.leads.find((l) => l.id === state.currentLeadId);
      if (lead) openConvertCustomerModal(lead, readDrawerEdits(), getCustomerForLead(lead.id));
    });
    document.getElementById('quickLoseBtn').addEventListener('click', () => {
      const lead = state.leads.find((l) => l.id === state.currentLeadId);
      if (lead) openLostReasonModal(lead, readDrawerEdits());
    });

    document.getElementById('saveLeadBtn').addEventListener('click', () => saveCurrentLeadForm(false));
    document.getElementById('saveAndNextBtn').addEventListener('click', () => saveCurrentLeadForm(true));
    document.getElementById('deleteLeadBtn').addEventListener('click', deleteCurrentLead);

    document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
    document.getElementById('modalBackdrop').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeModal();
    });

    document.addEventListener('keydown', (e) => {
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      if (e.key === 'Escape') {
        if (!document.getElementById('modalBackdrop').hidden) closeModal();
        else if (state.currentLeadId) closeLeadDrawer();
      } else if (e.key === '/' && !typing && !state.currentLeadId && state.user) {
        e.preventDefault();
        document.getElementById('searchInput').focus();
      } else if (!typing && state.currentLeadId && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const idx = state.queueIds.indexOf(state.currentLeadId);
        if (e.key === 'ArrowLeft' && idx > 0) openLeadDrawer(state.queueIds[idx - 1], state.queueIds);
        if (e.key === 'ArrowRight' && idx >= 0 && idx < state.queueIds.length - 1) {
          openLeadDrawer(state.queueIds[idx + 1], state.queueIds);
        }
      }
    });
  }

  /* =====================================================================
   * Boot
   * ===================================================================== */
  async function init() {
    bindEvents();
    sb.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        if (!state.user || state.user.id !== session.user.id) onSignedIn(session.user);
      } else if (event === 'SIGNED_OUT') {
        onSignedOut();
      }
    });

    const { data } = await sb.auth.getSession();
    if (data?.session?.user) await onSignedIn(data.session.user);
    else showAuthScreen();
  }

  init();
})();
