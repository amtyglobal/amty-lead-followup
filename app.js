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
    templates: [],
    sentLog: [], // array of { id, lead_id, template_id, template_name, mode, sent_by, sent_at }
    activity: [], // array of { id, lead_id, lead_name, action, summary, changes, actor, created_at }
    settings: { ...DEFAULT_SETTINGS },

    activeView: 'today',
    search: '',
    filterStatus: '',
    filterModel: '',
    filterSource: '',
    filterPriority: '',
    sortBy: 'date_asc',
    hideSentToday: false,

    currentLeadId: null,
    queueIds: [],
    realtimeChannel: null,
    reloadTimer: null,
    hasPickedInitialView: false,
  };

  /* =====================================================================
   * Date & Utility Helpers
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

  function setSyncState(status, text) {
    const dot = document.getElementById('syncDot');
    const label = document.getElementById('syncText');
    if (dot) dot.className = `sync-dot ${status}`;
    if (label) label.textContent = text;
  }

  /* =====================================================================
   * Supabase Data Layer
   * ===================================================================== */
  async function loadAllData(showToastAfter = false) {
    if (!state.user) return;
    setSyncState('syncing', 'Syncing…');
    try {
      const [leadsRes, tplRes, sentRes, actRes, setRes] = await Promise.all([
        sb.from('leads').select('*').order('next_follow_up_date', { ascending: true, nullsFirst: false }),
        sb.from('wa_templates').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
        sb.from('wa_sent_log').select('*').order('sent_at', { ascending: false }).limit(1000),
        sb.from('lead_activity').select('*').order('created_at', { ascending: false }).limit(150),
        sb.from('app_settings').select('*').eq('id', 1).maybeSingle(),
      ]);

      if (leadsRes.error) throw leadsRes.error;
      if (tplRes.error) throw tplRes.error;
      if (sentRes.error) throw sentRes.error;
      if (actRes.error) throw actRes.error;
      if (setRes.error) throw setRes.error;

      state.leads = leadsRes.data || [];
      state.templates = tplRes.data || [];
      state.sentLog = sentRes.data || [];
      state.activity = actRes.data || [];
      if (setRes.data) {
        state.settings = { ...DEFAULT_SETTINGS, ...setRes.data };
      }

      if (!state.hasPickedInitialView) {
        state.hasPickedInitialView = true;
        const overdue = getViewLeads(state.leads, 'overdue').length;
        const today = getViewLeads(state.leads, 'today').length;
        state.activeView = overdue > 0 ? 'overdue' : today > 0 ? 'today' : 'tomorrow';
      }

      setSyncState('online', `Live • ${state.leads.length} leads`);
      renderAll();
      if (showToastAfter) showToast('Synced with cloud!', 'success');
    } catch (err) {
      setSyncState('offline', 'Sync error');
      showToast('Failed to load cloud data: ' + err.message, 'error');
    }
  }

  function scheduleReload() {
    clearTimeout(state.reloadTimer);
    state.reloadTimer = setTimeout(() => loadAllData(false), 350);
  }

  function startRealtime() {
    if (state.realtimeChannel) {
      sb.removeChannel(state.realtimeChannel);
    }
    state.realtimeChannel = sb
      .channel('amty-live-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wa_templates' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wa_sent_log' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lead_activity' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, scheduleReload)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setSyncState('online', `Live • ${state.leads.length} leads`);
        }
      });
  }

  function stopRealtime() {
    if (state.realtimeChannel) {
      sb.removeChannel(state.realtimeChannel);
      state.realtimeChannel = null;
    }
  }

  async function logActivity(leadId, leadName, action, summary, changes = {}) {
    await sb.from('lead_activity').insert({
      lead_id: leadId || null,
      lead_name: leadName || '',
      action,
      summary,
      changes,
      actor: actorName(),
    });
  }

  /* =====================================================================
   * Lead Helpers & Quality Checks
   * ===================================================================== */
  function cleanDigits(phone) {
    return String(phone || '').replace(/\D+/g, '');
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
        return p
          .replace(/\br(\d+)\s*pro\b/gi, (_, n) => `R${n} Pro`)
          .replace(/\b([rq])(\d+)\b/gi, (_, l, n) => `${l.toUpperCase()}${n}`)
          .replace(/\bspace\s*walker\b/gi, 'Space Walker');
      })
      .filter(Boolean)
      .join(' / ');
  }

  function isStandardStatus(status) {
    if (!status) return false;
    return STANDARD_STATUSES.some((s) => s.toLowerCase() === status.trim().toLowerCase());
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
      const d = cleanDigits(l.phone);
      if (!d) continue;
      counts[d] = (counts[d] || 0) + 1;
    }
    return counts;
  }

  function getLeadIssues(lead, phoneCounts) {
    const issues = [];
    const digits = cleanDigits(lead.phone);
    if (digits && phoneCounts[digits] > 1) {
      issues.push({ key: 'duplicate', label: `Duplicate # (${phoneCounts[digits]}x)`, severity: 'error' });
    }
    if (!isValidPhone(lead.phone)) {
      issues.push({ key: 'invalid_phone', label: `Invalid # (${digits.length} digits)`, severity: 'error' });
    }
    if (isPlaceholderName(lead.name)) {
      issues.push({ key: 'placeholder', label: 'Placeholder name', severity: 'warn' });
    }
    if (!lead.status || !lead.status.trim()) {
      issues.push({ key: 'blank_status', label: 'Blank status', severity: 'warn' });
    } else if (!isStandardStatus(lead.status)) {
      issues.push({ key: 'nonstd_status', label: `Non-std status: ${lead.status}`, severity: 'warn' });
    }
    const diff = diffDaysFromToday(lead.next_follow_up_date);
    if (diff !== null && diff > 40) {
      issues.push({ key: 'far_date', label: `Far-out date (${formatDisplayDate(lead.next_follow_up_date)})`, severity: 'warn' });
    }
    if (!lead.next_follow_up_date) {
      issues.push({ key: 'blank_date', label: 'No follow-up date', severity: 'warn' });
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
   * Filtering & Sorting
   * ===================================================================== */
  function getViewLeads(leads, viewName) {
    const today = getTodayIso();
    const tomorrow = addDaysIso(today, 1);
    const weekEnd = addDaysIso(today, 7);

    switch (viewName) {
      case 'overdue':
        return leads.filter((l) => l.next_follow_up_date && l.next_follow_up_date < today);
      case 'today':
        return leads.filter((l) => l.next_follow_up_date === today);
      case 'tomorrow':
        return leads.filter((l) => l.next_follow_up_date === tomorrow);
      case 'week':
        return leads.filter((l) => l.next_follow_up_date && l.next_follow_up_date >= today && l.next_follow_up_date <= weekEnd);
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
      if (state.filterStatus) {
        if (state.filterStatus === '__BLANK__') {
          if (l.status && l.status.trim()) return false;
        } else if ((l.status || '').trim() !== state.filterStatus) {
          return false;
        }
      }
      if (
        state.filterModel &&
        !(l.model || '').toLowerCase().replace(/\s+/g, '').includes(state.filterModel.toLowerCase())
      ) {
        return false;
      }
      if (state.filterSource) {
        if (state.filterSource === '__BLANK__') {
          if (l.lead_source && l.lead_source.trim()) return false;
        } else if ((l.lead_source || '').trim() !== state.filterSource) {
          return false;
        }
      }
      if (state.filterPriority && !inferTags(l).includes(state.filterPriority)) {
        return false;
      }
      if (q) {
        const hay = `${l.name} ${l.phone} ${l.city} ${l.model} ${l.status} ${l.notes} ${l.branch} ${l.sales_person} ${l.legacy_row_number || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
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
   * Rendering
   * ===================================================================== */
  function statusClass(status) {
    const s = (status || '').trim().toLowerCase();
    if (!s) return 'status-blank';
    if (s.includes('demo') || s.includes('trial')) return 'status-demo';
    if (s.includes('visited')) return 'status-visited';
    if (s.includes('won')) return 'status-won';
    if (s.includes('lost')) return 'status-lost';
    if (s.includes('new inquiry')) return 'status-new';
    if (s.includes('follow-up scheduled')) return 'status-scheduled';
    return 'status-other';
  }

  function relDateBadge(iso) {
    const diff = diffDaysFromToday(iso);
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
    const statuses = new Set();
    const sources = new Set();
    const models = new Set();
    let hasBlankStatus = false;
    let hasBlankSource = false;

    for (const l of state.leads) {
      if (l.status && l.status.trim()) statuses.add(l.status.trim());
      else hasBlankStatus = true;

      if (l.lead_source && l.lead_source.trim()) sources.add(l.lead_source.trim());
      else hasBlankSource = true;

      if (l.model) {
        l.model.split(/[,/]+/).forEach((m) => {
          const clean = formatModelName(m.trim());
          if (clean && clean !== 'massage chair') models.add(clean);
        });
      }
    }

    const statusEl = document.getElementById('filterStatus');
    const prevStatus = state.filterStatus;
    statusEl.innerHTML =
      '<option value="">All Statuses</option>' +
      [...statuses].sort().map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('') +
      (hasBlankStatus ? '<option value="__BLANK__">(Blank Status)</option>' : '');
    statusEl.value = prevStatus;

    const modelEl = document.getElementById('filterModel');
    const prevModel = state.filterModel;
    modelEl.innerHTML =
      '<option value="">All Models</option>' +
      [...models].sort().map((m) => `<option value="${esc(m.toLowerCase().replace(/\s+/g, ''))}">${esc(m)}</option>`).join('');
    if ([...modelEl.options].some((o) => o.value === prevModel)) modelEl.value = prevModel;

    const sourceEl = document.getElementById('filterSource');
    const prevSource = state.filterSource;
    sourceEl.innerHTML =
      '<option value="">All Sources</option>' +
      [...sources].sort().map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('') +
      (hasBlankSource ? '<option value="__BLANK__">(Blank Source)</option>' : '');
    sourceEl.value = prevSource;
  }

  function renderAll() {
    const phoneCounts = computePhoneCounts(state.leads);
    const overdueCount = getViewLeads(state.leads, 'overdue').length;
    const todayCount = getViewLeads(state.leads, 'today').length;
    const tomorrowCount = getViewLeads(state.leads, 'tomorrow').length;
    const weekCount = getViewLeads(state.leads, 'week').length;
    const sentCount = getViewLeads(state.leads, 'sent').length;
    const healthCount = state.leads.filter((l) => getLeadIssues(l, phoneCounts).length > 0).length;

    document.getElementById('count-overdue').textContent = overdueCount;
    document.getElementById('count-today').textContent = todayCount;
    document.getElementById('count-tomorrow').textContent = tomorrowCount;
    document.getElementById('count-week').textContent = weekCount;
    document.getElementById('count-all').textContent = state.leads.length;
    document.getElementById('count-sent').textContent = sentCount;
    document.getElementById('count-templates').textContent = state.templates.length;
    document.getElementById('count-health').textContent = healthCount;
    document.getElementById('count-activity').textContent = state.activity.length;

    document.getElementById('kpi-overdue').textContent = overdueCount;
    document.getElementById('kpi-today').textContent = todayCount;
    document.getElementById('kpi-tomorrow').textContent = tomorrowCount;
    document.getElementById('kpi-sent').textContent = sentCount;
    document.getElementById('kpi-all').textContent = state.leads.length;

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.activeView);
    });
    document.getElementById('pageTitle').textContent = VIEW_TITLES[state.activeView] || 'Leads';
    document.getElementById('todayDateLabel').textContent = formatFriendlyToday();
    document.getElementById('signedInUser').textContent = actorName();

    updateModeToggle();

    const isLeadView = ['overdue', 'today', 'tomorrow', 'week', 'all', 'sent'].includes(state.activeView);
    document.getElementById('view-leads').classList.toggle('active', isLeadView);
    document.getElementById('view-templates').classList.toggle('active', state.activeView === 'templates');
    document.getElementById('view-health').classList.toggle('active', state.activeView === 'health');
    document.getElementById('view-activity').classList.toggle('active', state.activeView === 'activity');

    if (isLeadView) {
      populateFilterDropdowns();
      renderLeadsTable(phoneCounts);
    } else if (state.activeView === 'templates') {
      renderTemplatesView();
    } else if (state.activeView === 'health') {
      renderHealthView(phoneCounts);
    } else if (state.activeView === 'activity') {
      renderActivityView();
    }
  }

  function renderLeadsTable(phoneCounts) {
    const viewLeads = getViewLeads(state.leads, state.activeView);
    const filtered = applyFilters(viewLeads);
    const tbody = document.getElementById('leadsTableBody');
    const emptyEl = document.getElementById('leadsEmptyState');

    const hasFilters =
      state.search ||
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
            <td>
              <div class="lead-name">${esc(lead.name || '(No Name)')}</div>
              <div class="lead-sub">${esc(metaParts.join(' · ') || 'Cloud lead')}</div>
              ${issueBadges ? `<div class="tag-row">${issueBadges}</div>` : ''}
            </td>
            <td class="phone-cell ${phoneValid ? '' : 'phone-invalid'}">${esc(lead.phone || '—')}</td>
            <td>
              <div>${esc(lead.city || '—')}</div>
              ${lead.model ? `<span class="model-pill">${esc(formatModelName(lead.model))}</span>` : ''}
            </td>
            <td>
              <div class="date-main">${formatDisplayDate(lead.next_follow_up_date)}</div>
              ${relDateBadge(lead.next_follow_up_date)}
            </td>
            <td>
              <span class="status-pill ${statusClass(lead.status)}">${esc(lead.status || 'Blank')}</span>
            </td>
            <td>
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

  function renderHealthView(phoneCounts) {
    const buckets = [
      {
        title: 'Duplicate Phone Numbers',
        desc: 'Same number appears in multiple leads',
        items: state.leads.filter((l) => {
          const d = cleanDigits(l.phone);
          return d && phoneCounts[d] > 1;
        }),
        detail: (l) => `${l.phone} • ${formatDisplayDate(l.next_follow_up_date)} • ${l.status || 'Blank'}`,
      },
      {
        title: 'Invalid Phone Lengths (≠ 10 digits)',
        desc: 'Fix before sending WhatsApp messages',
        items: state.leads.filter((l) => !isValidPhone(l.phone)),
        detail: (l) => `${l.phone || '(empty)'} (${cleanDigits(l.phone).length} digits)`,
      },
      {
        title: 'Far-Out / Suspicious Dates (> 40 days)',
        desc: 'Check for year typos or DD/MM vs MM/DD swaps',
        items: state.leads.filter((l) => {
          const d = diffDaysFromToday(l.next_follow_up_date);
          return d !== null && d > 40;
        }),
        detail: (l) => `${formatDisplayDate(l.next_follow_up_date)} • ${l.notes || 'No notes'}`,
      },
      {
        title: 'Blank Follow-Up Status',
        desc: 'Assign a standardized status',
        items: state.leads.filter((l) => !l.status || !l.status.trim()),
        detail: (l) => `${l.phone} • ${formatDisplayDate(l.next_follow_up_date)}`,
      },
      {
        title: 'Non-Standard Status Labels',
        desc: 'Standardize for clean filtering',
        items: state.leads.filter((l) => l.status && l.status.trim() && !isStandardStatus(l.status)),
        detail: (l) => `Current: "${l.status}"`,
      },
      {
        title: 'Placeholder Names ("xyz")',
        desc: 'Update customer name after calling',
        items: state.leads.filter((l) => isPlaceholderName(l.name)),
        detail: (l) => `${l.phone} • ${l.city || '—'} • ${l.notes || '—'}`,
      },
    ];

    document.getElementById('healthGrid').innerHTML = buckets
      .map(
        (b) => `
        <div class="health-card">
          <div class="health-head">
            <div>
              <h3>${esc(b.title)}</h3>
              <div class="panel-sub">${esc(b.desc)}</div>
            </div>
            <span class="nav-badge ${b.items.length ? 'badge-amber' : 'badge-green'}">${b.items.length}</span>
          </div>
          <div class="health-list">
            ${
              b.items.length === 0
                ? '<div class="health-item" style="cursor:default;color:#067647;">&#10003; All clean!</div>'
                : b.items
                    .map(
                      (l) => `
                    <div class="health-item" data-health-lead="${esc(l.id)}">
                      <div>
                        <strong>${esc(l.name || '(Blank)')}</strong>
                        <div style="font-size:11.5px;color:#667085;">${esc(b.detail(l))}</div>
                      </div>
                      <button class="btn btn-secondary btn-xs">Fix</button>
                    </div>`
                    )
                    .join('')
            }
          </div>
        </div>`
      )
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
              <th>When</th>
              <th>Action</th>
              <th>Lead</th>
              <th>Details / Changes</th>
              <th>By</th>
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
   * Drawer (Composer + Edit + Focus Queue)
   * ===================================================================== */
  function openLeadDrawer(leadId, queueIds = null) {
    const lead = state.leads.find((l) => l.id === leadId);
    if (!lead) return;

    state.currentLeadId = leadId;
    if (Array.isArray(queueIds)) state.queueIds = queueIds;
    else if (!state.queueIds.includes(leadId)) state.queueIds = [leadId];

    const phoneCounts = computePhoneCounts(state.leads);
    const issues = getLeadIssues(lead, phoneCounts);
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

    document.getElementById('drawerAlerts').innerHTML = issues
      .map(
        (i) =>
          `<div class="alert-box ${i.severity === 'error' ? 'danger' : ''}"><strong>${
            i.severity === 'error' ? 'Action needed:' : 'Heads up:'
          }</strong> ${esc(i.label)}${
            i.key === 'placeholder'
              ? ` — greeting will use "${esc(state.settings.fallback_greeting)}" instead of "${esc(lead.name)}".`
              : ''
          }</div>`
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
    const len = document.getElementById('composerMessage').value.length;
    document.getElementById('charCount').textContent = `${len} chars`;
  }

  function updateSentButton(leadId) {
    const entries = getSentForLead(leadId);
    const sentToday = getSentTodayForLead(leadId);
    const btn = document.getElementById('toggleSentBtn');
    const box = document.getElementById('sentHistoryBox');

    if (sentToday.length > 0) {
      btn.textContent = '✓ Sent Today';
      btn.classList.add('is-sent');
    } else {
      btn.textContent = 'Mark as Sent';
      btn.classList.remove('is-sent');
    }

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
    if (!isValidPhone(lead.phone)) {
      showToast('Fix the phone number (10 digits) before opening WhatsApp.', 'error');
      return;
    }
    const msg = document.getElementById('composerMessage').value.trim();
    const url = buildWaUrl(lead.phone, msg, mode);
    openWaLink(url, mode);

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

  async function saveCurrentLeadForm(advance = false) {
    const lead = state.leads.find((l) => l.id === state.currentLeadId);
    if (!lead) return;

    const updated = {
      name: document.getElementById('editName').value.trim(),
      phone: document.getElementById('editPhone').value.trim(),
      city: document.getElementById('editCity').value.trim(),
      model: document.getElementById('editModel').value.trim(),
      status: document.getElementById('editStatus').value.trim(),
      next_follow_up_date: document.getElementById('editNextDate').value.trim() || null,
      branch: document.getElementById('editBranch').value.trim(),
      sales_person: document.getElementById('editSalesPerson').value.trim(),
      lead_source: document.getElementById('editSource').value.trim(),
      notes: document.getElementById('editNotes').value.trim(),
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
        if (idx >= 0 && idx < state.queueIds.length - 1) {
          openLeadDrawer(state.queueIds[idx + 1], state.queueIds);
          return;
        }
      }
      showToast('No changes to save.');
      return;
    }

    setSyncState('syncing', 'Saving…');
    const { data, error } = await sb.from('leads').update(updated).eq('id', lead.id).select().single();
    if (error) {
      setSyncState('offline', 'Save failed');
      showToast('Error saving lead: ' + error.message, 'error');
      return;
    }

    const idxLocal = state.leads.findIndex((l) => l.id === lead.id);
    if (idxLocal >= 0) state.leads[idxLocal] = data;
    await logActivity(lead.id, data.name, 'updated', '', changes);
    setSyncState('online', `Live • ${state.leads.length} leads`);
    renderAll();
    showToast('Saved to cloud!', 'success');

    if (advance) {
      const idx = state.queueIds.indexOf(lead.id);
      if (idx >= 0 && idx < state.queueIds.length - 1) {
        openLeadDrawer(state.queueIds[idx + 1], state.queueIds);
      } else {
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
    if (error) {
      showToast('Delete failed: ' + error.message, 'error');
      return;
    }
    await logActivity(null, lead.name, 'deleted', `Deleted lead (${lead.phone})`);
    state.leads = state.leads.filter((l) => l.id !== lead.id);
    closeLeadDrawer();
    renderAll();
    showToast('Lead deleted.');
  }

  /* =====================================================================
   * Modals
   * ===================================================================== */
  function openModal(title, bodyHtml, footerHtml) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modalFooter').innerHTML = footerHtml || '';
    document.getElementById('modalBackdrop').hidden = false;
  }

  function closeModal() {
    document.getElementById('modalBackdrop').hidden = true;
  }

  function openTemplateModal(tplId = null) {
    const existing = tplId ? state.templates.find((t) => t.id === tplId) : null;
    openModal(
      existing ? 'Edit Template' : 'New WhatsApp Template',
      `
        <div class="form-row">
          <label class="field-label">Template Name</label>
          <input type="text" id="mTplName" value="${esc(existing?.name || '')}" placeholder="e.g. Showroom Offer (Hinglish)" />
        </div>
        <div class="form-grid-2">
          <div class="form-row">
            <label class="field-label">Category</label>
            <input type="text" id="mTplCat" value="${esc(existing?.category || 'Follow-Up')}" />
          </div>
          <div class="form-row">
            <label class="field-label">Language</label>
            <select id="mTplLang" class="select-full">
              ${['Hinglish', 'English', 'Hindi'].map((l) => `<option ${existing?.lang === l ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-row">
          <label class="field-label">Message Body</label>
          <textarea id="mTplBody" rows="7" placeholder="Namaste {{name}} ji! ...">${esc(existing?.body || '')}</textarea>
        </div>
        <div class="panel-sub">
          Placeholders: <code>{{name}}</code> <code>{{model}}</code> <code>{{city}}</code> <code>{{date}}</code> <code>{{notes}}</code> <code>{{sender}}</code> <code>{{company}}</code> <code>{{showroom}}</code>
        </div>
      `,
      `
        <button class="btn btn-secondary" onclick="document.getElementById('modalBackdrop').hidden=true">Cancel</button>
        <button class="btn btn-primary" id="mTplSaveBtn">Save Template</button>
      `
    );

    document.getElementById('mTplSaveBtn').onclick = async () => {
      const name = document.getElementById('mTplName').value.trim();
      const body = document.getElementById('mTplBody').value.trim();
      if (!name || !body) {
        showToast('Template name and body are required.', 'error');
        return;
      }
      const payload = {
        id: existing?.id || 'tpl_' + Date.now(),
        name,
        category: document.getElementById('mTplCat').value.trim() || 'General',
        lang: document.getElementById('mTplLang').value,
        body,
        sort_order: existing?.sort_order ?? state.templates.length + 1,
      };
      const { error } = await sb.from('wa_templates').upsert(payload);
      if (error) {
        showToast('Error saving template: ' + error.message, 'error');
        return;
      }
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
          <div class="form-row"><label class="field-label">City</label><input type="text" id="mLeadCity" /></div>
          <div class="form-row"><label class="field-label">Chair Model</label><input type="text" id="mLeadModel" placeholder="e.g. R8, Q7" /></div>
          <div class="form-row"><label class="field-label">Next Follow-Up Date</label><input type="date" id="mLeadDate" value="${getTodayIso()}" /></div>
          <div class="form-row">
            <label class="field-label">Status</label>
            <select id="mLeadStatus" class="select-full">
              ${STANDARD_STATUSES.map((s) => `<option>${esc(s)}</option>`).join('')}
            </select>
          </div>
          <div class="form-row"><label class="field-label">Lead Source</label><input type="text" id="mLeadSource" value="WhatsApp / Meta Ads" /></div>
          <div class="form-row"><label class="field-label">Sales Person</label><input type="text" id="mLeadSales" /></div>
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
      if (!name || !phone) {
        showToast('Name and phone are required.', 'error');
        return;
      }
      const payload = {
        logged_at: new Date().toLocaleString('en-IN'),
        name,
        phone,
        city: document.getElementById('mLeadCity').value.trim(),
        model: document.getElementById('mLeadModel').value.trim(),
        next_follow_up_date: document.getElementById('mLeadDate').value.trim() || null,
        status: document.getElementById('mLeadStatus').value,
        lead_source: document.getElementById('mLeadSource').value.trim(),
        sales_person: document.getElementById('mLeadSales').value.trim(),
        branch: '',
        notes: document.getElementById('mLeadNotes').value.trim(),
        updated_by: actorName(),
      };
      const { data, error } = await sb.from('leads').insert(payload).select().single();
      if (error) {
        showToast('Failed to add lead: ' + error.message, 'error');
        return;
      }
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
      if (error) {
        showToast('Failed to save settings: ' + error.message, 'error');
        return;
      }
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

  function exportCsvFile() {
    const headers = [
      'Logged At',
      'Customer Full Name',
      'Phone Number',
      'City / Location',
      'Chair Model Interested',
      'Next Follow-Up Date',
      'Follow-Up Status',
      'Customer Remarks / Discussion Notes',
      'Branch',
      'Sales Person',
      'Lead Source',
      'Last Messaged',
    ];
    const csvEsc = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [headers.join(',')];
    for (const l of state.leads) {
      const sent = getSentForLead(l.id);
      const lastMsg = sent.length ? formatDateTime(sent[0].sent_at) : '';
      rows.push(
        [
          l.logged_at,
          l.name,
          l.phone,
          l.city,
          l.model,
          l.next_follow_up_date ? formatDisplayDate(l.next_follow_up_date) : '',
          l.status,
          l.notes,
          l.branch,
          l.sales_person,
          l.lead_source,
          lastMsg,
        ]
          .map(csvEsc)
          .join(',')
      );
    }
    downloadBlob(rows.join('\r\n'), `amty-leads-backup-${getTodayIso()}.csv`, 'text/csv;charset=utf-8;');
    showToast('CSV backup downloaded!', 'success');
  }

  function openExportModal() {
    openModal(
      'Export Cloud Backup',
      `<p style="margin-top:0;font-size:13px;color:#475467;">
        All <strong>${state.leads.length} leads</strong>, <strong>${state.templates.length} templates</strong>, and follow-up logs are stored live in Supabase. Download a local backup anytime:
      </p>`,
      `
        <button class="btn btn-secondary" id="expJsonBtn">Download Full JSON Backup</button>
        <button class="btn btn-primary" id="expCsvBtn">Download Leads CSV</button>
      `
    );
    document.getElementById('expCsvBtn').onclick = () => exportCsvFile();
    document.getElementById('expJsonBtn').onclick = () => {
      const backup = {
        exportedAt: new Date().toISOString(),
        leads: state.leads,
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
        if (ch === '"' && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') inQuotes = false;
        else cell += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') {
          row.push(cell.trim());
          cell = '';
        } else if (ch === '\n' || ch === '\r') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(cell.trim());
          if (row.some((c) => c !== '')) rows.push(row);
          row = [];
          cell = '';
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
      if (rows.length < 2) {
        showToast('CSV appears empty or invalid.', 'error');
        return;
      }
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
          city: r[cCity] || '',
          model: r[cModel] || '',
          next_follow_up_date: nextIso,
          status: r[cStatus] || 'Follow-Up Scheduled',
          notes: r[cNotes] || '',
          branch: r[cBranch] || '',
          sales_person: r[cSales] || '',
          lead_source: r[cSource] || 'CSV Import',
          updated_by: actorName(),
        });
      }

      if (batch.length === 0) {
        showToast('No lead rows found in CSV.', 'error');
        return;
      }
      if (!confirm(`Append ${batch.length} new leads from "${file.name}" into your cloud database?`)) return;

      const { error } = await sb.from('leads').insert(batch);
      if (error) {
        showToast('Import failed: ' + error.message, 'error');
        return;
      }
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
    }, 2800);
  }

  /* =====================================================================
   * Auth UI Flow
   * ===================================================================== */
  function showAuthScreen(errorMsg = '') {
    document.getElementById('authScreen').hidden = false;
    document.getElementById('appShell').hidden = true;
    const errEl = document.getElementById('authError');
    if (errorMsg) {
      errEl.textContent = errorMsg;
      errEl.hidden = false;
    } else {
      errEl.hidden = true;
    }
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
  function bindEvents() {
    // Login form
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

    document.getElementById('signOutBtn').addEventListener('click', async () => {
      await sb.auth.signOut();
    });

    // Nav items
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeView = btn.dataset.view;
        document.getElementById('sidebar').classList.remove('open');
        renderAll();
      });
    });

    document.querySelectorAll('.kpi-card').forEach((card) => {
      card.addEventListener('click', () => {
        state.activeView = card.dataset.jump;
        renderAll();
      });
    });

    document.getElementById('menuBtn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.add('open');
    });
    document.getElementById('sidebarCloseBtn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('open');
    });

    // Mode toggle (persists to cloud app_settings)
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

    // Search & filters
    document.getElementById('searchInput').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderAll();
    });
    document.getElementById('searchClearBtn').addEventListener('click', () => {
      state.search = '';
      document.getElementById('searchInput').value = '';
      renderAll();
    });
    document.getElementById('filterStatus').addEventListener('change', (e) => {
      state.filterStatus = e.target.value;
      renderAll();
    });
    document.getElementById('filterModel').addEventListener('change', (e) => {
      state.filterModel = e.target.value;
      renderAll();
    });
    document.getElementById('filterSource').addEventListener('change', (e) => {
      state.filterSource = e.target.value;
      renderAll();
    });
    document.getElementById('sortBy').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderAll();
    });
    document.getElementById('hideSentToday').addEventListener('change', (e) => {
      state.hideSentToday = e.target.checked;
      renderAll();
    });
    document.getElementById('resetFiltersBtn').addEventListener('click', () => {
      state.search = '';
      state.filterStatus = '';
      state.filterModel = '';
      state.filterSource = '';
      state.filterPriority = '';
      state.hideSentToday = false;
      document.getElementById('searchInput').value = '';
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
      if (list.length === 0) return;
      openLeadDrawer(list[0].id, list.map((l) => l.id));
    });

    document.getElementById('leadsTableBody').addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-id]');
      if (!row) return;
      const list = applyFilters(getViewLeads(state.leads, state.activeView)).map((l) => l.id);
      openLeadDrawer(row.dataset.id, list);
    });

    // Templates actions
    document.getElementById('newTemplateBtn').addEventListener('click', () => openTemplateModal(null));
    document.getElementById('templatesGrid').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-tpl-action]');
      if (!btn) return;
      const id = btn.dataset.tplId;
      const action = btn.dataset.tplAction;
      const tpl = state.templates.find((t) => t.id === id);
      if (!tpl) return;
      if (action === 'edit') {
        openTemplateModal(id);
      } else if (action === 'duplicate') {
        await sb.from('wa_templates').insert({
          id: 'tpl_' + Date.now(),
          name: tpl.name + ' (Copy)',
          category: tpl.category,
          lang: tpl.lang,
          body: tpl.body,
          sort_order: state.templates.length + 1,
        });
        await loadAllData(false);
        showToast('Template duplicated!', 'success');
      } else if (action === 'delete') {
        if (state.templates.length <= 1) {
          showToast('Keep at least one template.', 'error');
          return;
        }
        if (!confirm(`Delete template "${tpl.name}"?`)) return;
        await sb.from('wa_templates').delete().eq('id', id);
        await loadAllData(false);
        showToast('Template deleted.');
      }
    });

    // Health view click
    document.getElementById('healthGrid').addEventListener('click', (e) => {
      const item = e.target.closest('[data-health-lead]');
      if (!item) return;
      openLeadDrawer(item.dataset.healthLead, [item.dataset.healthLead]);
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

    // Composer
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
    document.getElementById('copyMsgBtn').addEventListener('click', () => {
      copyText(document.getElementById('composerMessage').value, 'Message copied!');
    });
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
          .insert({
            lead_id: lead.id,
            template_name: 'Manual mark',
            mode: 'manual',
            sent_by: actorName(),
          })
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
        if (!state.user || state.user.id !== session.user.id) {
          onSignedIn(session.user);
        }
      } else if (event === 'SIGNED_OUT') {
        onSignedOut();
      }
    });

    const { data } = await sb.auth.getSession();
    if (data?.session?.user) {
      await onSignedIn(data.session.user);
    } else {
      showAuthScreen();
    }
  }

  init();
})();
