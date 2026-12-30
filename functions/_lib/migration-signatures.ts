/*
 * СГЕНЕРИРОВАННЫЙ ФАЙЛ. Не править руками.
 * Источник: файлы migrations/*.sql
 * Пересборка: node scripts/build-migration-map.js
 *
 * След, который каждая миграция оставляет в схеме. По нему раздел «Миграции»
 * отвечает, применена она или ещё ждёт: сверяет подпись с настоящей базой.
 *
 * Руками этот список вести нельзя — он разойдётся с миграциями молча, и
 * админка начнёт уверенно показывать неверное состояние базы.
 */

export interface MigrationSignature {
  readonly file: string;
  /** Таблицы, которые миграция создаёт. */
  readonly tables: readonly string[];
  /** Колонки, которые она добавляет к уже существующим таблицам. */
  readonly columns: Readonly<Record<string, readonly string[]>>;
  readonly indexes: readonly string[];
  readonly triggers: readonly string[];
}

export const MIGRATION_SIGNATURES: readonly MigrationSignature[] = [
  {
    file: '0001_create_articles.sql',
    tables: ['articles'],
    columns: {},
    indexes: ['idx_articles_updated_at', 'idx_articles_date'],
    triggers: [],
  },
  {
    file: '0002_meta_capi_diagnostics.sql',
    tables: ['meta_capi_diagnostics'],
    columns: {},
    indexes: ['idx_meta_capi_diagnostics_created_at', 'idx_meta_capi_diagnostics_event', 'idx_meta_capi_diagnostics_status'],
    triggers: [],
  },
  {
    file: '0003_meta_capi_diagnostics_quality.sql',
    tables: [],
    columns: {
      meta_capi_diagnostics: ['form_id', 'form_variant', 'contact_method', 'lead_source_page', 'match_quality_score'],
    },
    indexes: ['idx_meta_capi_diagnostics_form_created', 'idx_meta_capi_diagnostics_page_created', 'idx_meta_capi_diagnostics_quality'],
    triggers: [],
  },
  {
    file: '0004_meta_capi_diagnostics_enrichment.sql',
    tables: [],
    columns: {
      meta_capi_diagnostics: ['event_source_url', 'page_path_normalized', 'lead_value', 'lead_currency', 'score_identity', 'score_attribution', 'score_consent', 'score_context'],
    },
    indexes: ['idx_meta_capi_diag_norm_path_created', 'idx_meta_capi_diag_value_created', 'idx_meta_capi_diag_event_source_created'],
    triggers: [],
  },
  {
    file: '0005_meta_outbox.sql',
    tables: ['meta_outbox'],
    columns: {},
    indexes: ['idx_meta_outbox_status_next_retry', 'idx_meta_outbox_event'],
    triggers: [],
  },
  {
    file: '0006_articles_status_and_versions.sql',
    tables: ['article_versions'],
    columns: {
      articles: ['status'],
    },
    indexes: ['idx_articles_status_published_at', 'idx_article_versions_slug_created_at'],
    triggers: [],
  },
  {
    file: '0007_articles_case_data.sql',
    tables: [],
    columns: {
      articles: ['case_data_json'],
    },
    indexes: [],
    triggers: [],
  },
  {
    file: '0008_leads_and_page_stats.sql',
    tables: ['leads', 'page_stats_daily', 'visitor_hashes_daily'],
    columns: {},
    indexes: ['idx_leads_status_created', 'idx_leads_created', 'idx_visitor_hashes_day'],
    triggers: [],
  },
  {
    file: '0009_leads_dedupe_quality.sql',
    tables: [],
    columns: {
      leads: ['submissions_count', 'last_submitted_at', 'quality'],
    },
    indexes: [],
    triggers: [],
  },
  {
    file: '0010_leads_meta_quality.sql',
    tables: [],
    columns: {
      leads: ['fbp', 'fbc', 'event_source_url', 'external_id', 'marketing_consent'],
    },
    indexes: [],
    triggers: [],
  },
  {
    file: '0011_leads_utm.sql',
    tables: [],
    columns: {
      leads: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'],
    },
    indexes: [],
    triggers: [],
  },
  {
    file: '0012_admin_control_center.sql',
    tables: ['lead_activity'],
    columns: {
      leads: ['pipeline_stage', 'next_action_at', 'loss_reason', 'notes', 'deal_value', 'deal_currency'],
    },
    indexes: ['idx_leads_pipeline_stage_next_action', 'idx_leads_next_action', 'idx_lead_activity_lead_created'],
    triggers: [],
  },
  {
    file: '0013_site_sections.sql',
    tables: ['site_sections', 'site_section_versions'],
    columns: {},
    indexes: ['idx_site_sections_status_updated', 'idx_site_section_versions_key_created'],
    triggers: [],
  },
  {
    file: '0014_crm_workspace.sql',
    tables: ['crm_notes', 'crm_tasks', 'crm_tags', 'crm_lead_tags'],
    columns: {
      leads: ['priority', 'lead_score', 'next_action_text', 'pipeline_changed_at', 'last_contacted_at', 'closed_at', 'crm_revision'],
      lead_activity: ['actor', 'entity_type', 'entity_id', 'action_id', 'metadata_json'],
    },
    indexes: ['idx_leads_crm_priority_score', 'idx_leads_crm_pipeline_updated', 'idx_lead_activity_action', 'idx_lead_activity_entity', 'idx_crm_notes_lead_pinned_created', 'idx_crm_tasks_status_due', 'idx_crm_tasks_lead_status', 'idx_crm_lead_tags_tag_lead'],
    triggers: [],
  },
  {
    file: '0015_lead_consent_receipts.sql',
    tables: [],
    columns: {
      leads: ['consent_version', 'consent_source', 'consent_region', 'consent_timestamp', 'consent_recorded_at'],
    },
    indexes: ['idx_leads_consent_eligibility'],
    triggers: [],
  },
  {
    file: '0016_meta_diagnostics_retention.sql',
    tables: [],
    columns: {},
    indexes: [],
    triggers: ['trg_meta_capi_diagnostics_retention'],
  },
  {
    file: '0017_crm_correctness.sql',
    tables: [],
    columns: {
      leads: ['crm_action_id', 'quality_revision', 'quality_updated_at', 'quality_action_id', 'quality_processing'],
      crm_notes: ['revision', 'action_id'],
      crm_tasks: ['revision', 'action_id'],
    },
    indexes: ['idx_leads_quality_revision', 'idx_crm_notes_action_id', 'idx_crm_tasks_action_id', 'idx_crm_notes_lead_revision', 'idx_crm_tasks_lead_revision'],
    triggers: [],
  },
  {
    file: '0018_tracking_request_nonces.sql',
    tables: ['tracking_request_nonces', 'tracking_signature_daily'],
    columns: {},
    indexes: ['idx_tracking_request_nonces_expires', 'idx_tracking_signature_daily_day'],
    triggers: ['trg_tracking_request_nonces_retention', 'trg_tracking_signature_daily_retention', 'trg_tracking_signature_daily_retention_update'],
  },
  {
    file: '0019_lead_ingestion_idempotency.sql',
    tables: ['lead_ingestions'],
    columns: {},
    indexes: ['idx_lead_ingestions_lead_received'],
    triggers: [],
  },
  {
    file: '0020_leads_soft_delete.sql',
    tables: [],
    columns: {
      leads: ['deleted_at', 'deleted_reason'],
    },
    indexes: ['idx_leads_active_recent', 'idx_leads_deleted_at'],
    triggers: [],
  },
  {
    file: '0021_planner.sql',
    tables: ['planner_weeks'],
    columns: {},
    indexes: ['idx_planner_weeks_updated'],
    triggers: [],
  },
  {
    file: '0022_leads_form_source.sql',
    tables: [],
    columns: {
      leads: ['form_id', 'form_variant'],
    },
    indexes: ['idx_leads_form_created'],
    triggers: [],
  },
  {
    file: '0023_ad_spend.sql',
    tables: ['ad_spend'],
    columns: {},
    indexes: ['idx_ad_spend_slot', 'idx_ad_spend_day'],
    triggers: [],
  },
  {
    file: '0024_admin_goals.sql',
    tables: ['admin_goals'],
    columns: {},
    indexes: ['idx_admin_goals_period'],
    triggers: [],
  },
  {
    file: '0025_crm_speed.sql',
    tables: ['crm_templates'],
    columns: {
      leads: ['first_response_at'],
    },
    indexes: ['idx_leads_first_response', 'idx_crm_templates_sort'],
    triggers: [],
  },
  {
    file: '0026_leads_geo_device.sql',
    tables: [],
    columns: {
      leads: ['country', 'device'],
    },
    indexes: ['idx_leads_country_created', 'idx_leads_device_created'],
    triggers: [],
  },
  {
    file: '0027_web_vitals.sql',
    tables: ['web_vitals_daily'],
    columns: {},
    indexes: ['idx_web_vitals_day'],
    triggers: [],
  },
  {
    file: '0028_admin_alerts.sql',
    tables: ['admin_alerts'],
    columns: {},
    indexes: ['idx_admin_alerts_open', 'idx_admin_alerts_notify'],
    triggers: [],
  },
  {
    file: '0029_planner_template.sql',
    tables: ['planner_template'],
    columns: {},
    indexes: [],
    triggers: [],
  },
  {
    file: '0030_pagespeed_history.sql',
    tables: ['pagespeed_history'],
    columns: {},
    indexes: ['idx_pagespeed_history_day'],
    triggers: [],
  },
  {
    file: '0031_media_alt.sql',
    tables: ['media_alt'],
    columns: {},
    indexes: [],
    triggers: [],
  },
  {
    file: '0032_clients.sql',
    tables: ['clients', 'client_months', 'client_access', 'client_notes'],
    columns: {},
    indexes: ['idx_clients_status', 'idx_clients_lead', 'idx_client_months_month', 'idx_client_access_client', 'idx_client_notes_client'],
    triggers: [],
  },
  {
    file: '0033_finance.sql',
    tables: ['invoices', 'finance_expenses', 'time_entries', 'finance_settings'],
    columns: {},
    indexes: ['idx_invoices_status', 'idx_invoices_client', 'idx_finance_expenses_day', 'idx_time_entries_day'],
    triggers: [],
  },
  {
    file: '0034_page_locks.sql',
    tables: ['page_locks', 'page_lock_events', 'page_lock_subscribers'],
    columns: {},
    indexes: ['idx_page_locks_locked', 'idx_page_lock_events_created', 'idx_page_lock_subscribers_created'],
    triggers: [],
  },
  {
    file: '0035_page_lock_contacts.sql',
    tables: [],
    columns: {
      page_lock_subscribers: ['phone', 'telegram', 'marketing_consent', 'consent_at', 'consent_region'],
    },
    indexes: ['idx_page_lock_subscribers_email', 'idx_page_lock_subscribers_phone', 'idx_page_lock_subscribers_telegram'],
    triggers: [],
  },
  {
    file: '0036_admin_2fa.sql',
    tables: ['admin_2fa'],
    columns: {},
    indexes: [],
    triggers: [],
  },
  {
    file: '0037_form_guard_daily.sql',
    tables: ['form_guard_daily'],
    columns: {},
    indexes: [],
    triggers: [],
  },
  {
    file: '0038_meta_outbox_cleanup_index.sql',
    tables: [],
    columns: {},
    indexes: ['idx_meta_outbox_status_updated'],
    triggers: [],
  },
  {
    file: '0039_leads_dedupe_index.sql',
    tables: [],
    columns: {
      leads: ['dedupe_email', 'dedupe_phone', 'dedupe_telegram'],
    },
    indexes: ['idx_leads_dedupe_email', 'idx_leads_dedupe_phone', 'idx_leads_dedupe_telegram'],
    triggers: [],
  },
  {
    file: '0040_versions_retention.sql',
    tables: [],
    columns: {},
    indexes: ['idx_article_versions_slug_id', 'idx_site_section_versions_key_id'],
    triggers: ['trg_article_versions_retention', 'trg_site_section_versions_retention'],
  },
  {
    file: '0041_invoice_one_off_sales.sql',
    tables: [],
    columns: {
      invoices: ['kind', 'payer'],
    },
    indexes: ['idx_invoices_kind'],
    triggers: [],
  },
  {
    file: '0042_articles_featured_order.sql',
    tables: [],
    columns: {
      articles: ['featured_order'],
    },
    indexes: ['idx_articles_featured_order'],
    triggers: [],
  },
  {
    file: '0043_admin_alerts_dismissed.sql',
    tables: [],
    columns: {
      admin_alerts: ['dismissed_at'],
    },
    indexes: [],
    triggers: [],
  },
  {
    file: '0044_connected_workspace.sql',
    tables: ['client_work', 'invoice_payments', 'client_tasks', 'client_work_resources', 'client_work_months', 'client_work_activity'],
    columns: {
      clients: ['needs', 'interests', 'relationship_type', 'workspace_key'],
      invoices: ['work_id', 'request_key'],
      time_entries: ['work_id', 'request_key'],
    },
    indexes: ['idx_client_workspace_key', 'idx_client_work_client', 'idx_invoice_request', 'idx_invoice_work_month', 'idx_time_request', 'idx_time_work', 'idx_payments_invoice', 'idx_payments_date', 'idx_client_tasks_due', 'idx_client_tasks_work', 'idx_client_task_reminder', 'idx_work_resources', 'idx_work_activity'],
    triggers: ['work_created_history', 'work_changed_history', 'task_created_history', 'task_changed_history', 'invoice_reminder_links', 'time_work_guard_insert', 'time_work_guard_update', 'payment_amount_guard', 'invoice_ledger_guard', 'invoice_work_guard_insert', 'invoice_work_guard_update', 'payment_sync_invoice', 'invoice_paid_insert', 'invoice_paid_update'],
  },
  {
    file: '0045_google_organic_landing.sql',
    tables: [],
    columns: {
      leads: ['google_organic_landing_path'],
    },
    indexes: [],
    triggers: [],
  },
  {
    file: '0046_campaign_stats.sql',
    tables: ['campaign_stats'],
    columns: {},
    indexes: ['idx_campaign_stats_date', 'idx_campaign_stats_source_campaign'],
    triggers: [],
  },
  {
    file: '0047_finance_expense_request_key.sql',
    tables: [],
    columns: {
      finance_expenses: ['request_key'],
    },
    indexes: ['idx_finance_expenses_request'],
    triggers: [],
  },
  {
    file: '0048_campaign_stats_spend_known.sql',
    tables: [],
    columns: {
      campaign_stats: ['spend_known'],
    },
    indexes: [],
    triggers: [],
  },
  {
    file: '0049_seo_indexing.sql',
    tables: ['seo_indexing_settings', 'seo_indexing_urls', 'seo_indexing_runs'],
    columns: {},
    indexes: ['idx_seo_indexing_urls_path', 'idx_seo_indexing_runs_created'],
    triggers: [],
  },
  {
    file: '0050_adaptive_publishing.sql',
    tables: ['editorial_autopilot_settings', 'editorial_autopilot_log'],
    columns: {},
    indexes: ['idx_editorial_autopilot_log_created'],
    triggers: [],
  },
  {
    file: '0051_admin_security_state.sql',
    tables: ['admin_sessions', 'security_rate_windows'],
    columns: {},
    indexes: ['idx_admin_sessions_expiry', 'idx_security_rate_expiry'],
    triggers: ['ww_sessions_after_2fa_enable', 'ww_sessions_after_2fa_replace', 'ww_sessions_after_2fa_disable'],
  },
  {
    file: '0052_article_internal_id_index.sql',
    tables: [],
    columns: {},
    indexes: ['idx_articles_internal_id'],
    triggers: [],
  },
  {
    file: '0053_lead_analytics_ids.sql',
    tables: [],
    columns: {
      leads: ['ga_client_id', 'yandex_client_id', 'utm_id', 'gclid', 'wbraid', 'gbraid', 'yclid', 'fbclid'],
    },
    indexes: [],
    triggers: [],
  },
  {
    file: '0054_invoice_payment_sync.sql',
    tables: [],
    columns: {},
    indexes: [],
    triggers: ['payment_void_sync', 'invoice_amount_sync'],
  },
  {
    file: '0055_workflow.sql',
    tables: ['ww_placements', 'ww_ad_days', 'ww_experiments'],
    columns: {},
    indexes: ['ww_placements_project', 'ww_experiments_day'],
    triggers: [],
  },
  {
    file: '0056_receipt_links.sql',
    tables: ['ww_receipt_links'],
    columns: {},
    indexes: ['idx_ww_receipt_lead', 'idx_ww_receipt_placement'],
    triggers: [],
  },
  {
    file: '0057_contract_changes.sql',
    tables: ['ww_contract_changes'],
    columns: {},
    indexes: ['idx_ww_contract_client', 'idx_ww_contract_work'],
    triggers: ['ww_project_terms', 'ww_client_terms'],
  },
];
