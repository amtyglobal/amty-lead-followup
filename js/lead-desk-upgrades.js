// 1. Active follow-up queue (excludes 'won', 'lost', 'archived')
export async function fetchActiveLeads(supabase) {
  const { data, error } = await supabase
    .from('v_active_followups')
    .select('*')
    .order('follow_up_date', { ascending: true });
  if (error) throw error;
  return data;
}

// 2. Closed - Lost / Closed - Won routing
export async function setLeadOutcome(supabase, payload) {
  const { data, error } = await supabase.rpc('set_lead_outcome', {
    p_lead_id: payload.leadId,
    p_outcome: payload.outcome, // 'won' | 'lost'
    p_lost_reason: payload.lostReason ?? null,
    p_lost_notes: payload.lostNotes ?? null,
    p_items: payload.items ?? [], // [{ model_name, quantity, unit_price }]
    p_sale_date: payload.saleDate ?? new Date().toISOString().slice(0, 10),
    p_total_amount: payload.totalAmount ?? 0,
    p_branch: payload.branch ?? null,
    p_sales_person: payload.salesPerson ?? null,
  });
  if (error) throw error;
  return data;
}

// 3. Guided Fix Cleanup (preview + approve)
export async function fetchPendingCleanup(supabase) {
  const { data, error } = await supabase
    .from('cleanup_proposals')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}

export async function approveCleanupProposal(supabase, proposalId) {
  const { data, error } = await supabase.rpc('apply_cleanup_proposal', {
    p_proposal_id: proposalId,
  });
  if (error) throw error;
  return data;
}

// 4. Monthly / Yearly / Custom period sales & top-sold models
export async function fetchSalesAnalytics(supabase, { startDate, endDate }) {
  const [salesRes, modelsRes, lostRes] = await Promise.all([
    supabase
      .from('v_sales_performance_daily')
      .select('*')
      .gte('sale_date', startDate)
      .lte('sale_date', endDate),
    supabase
      .from('v_model_sales_ranking')
      .select('*')
      .gte('sale_date', startDate)
      .lte('sale_date', endDate),
    supabase.from('v_lost_leads_analytics').select('*'),
  ]);
  if (salesRes.error) throw salesRes.error;
  if (modelsRes.error) throw modelsRes.error;
  if (lostRes.error) throw lostRes.error;

  return {
    dailySales: salesRes.data,
    modelRanking: modelsRes.data,
    lostAnalytics: lostRes.data,
  };
}
