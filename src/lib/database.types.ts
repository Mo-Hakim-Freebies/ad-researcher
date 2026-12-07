/**
 * The Ad Researcher's tables, as the local store (src/lib/local-db) keeps them: one JSON file per table under ./data.
 * Same columns and types as before; only these five tables.
 */
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      ad_researcher_ads: {
        Row: {
          active: boolean | null
          ad_key: string
          analysis_cost_usd: number | null
          analysis_provider: string | null
          analysis_version: string | null
          brand: string
          cached: boolean | null
          collation_id: string | null
          collected_at: string
          copy: string
          cost_basis: string | null
          created_at: string
          elapsed_ms: number | null
          end_date: string | null
          error: string | null
          extracted: boolean
          family: string
          frames: Json
          headline: string
          id: string
          image_url: string | null
          input_tokens: number | null
          kind: string
          media_hash: string | null
          media_url: string | null
          model: string | null
          ocr: string
          position: number
          processing_since: string | null
          run_id: string
          sampled_times: Json | null
          source: string
          start_date: string | null
          status: string
          storage_path: string | null
          transcript: string
          updated_at: string
          url: string | null
          visual_notes: string
          visual_samples: number | null
          visual_version: string | null
          warning: string | null
          workspace_id: string
        }
        Insert: {
          active?: boolean | null
          ad_key: string
          analysis_cost_usd?: number | null
          analysis_provider?: string | null
          analysis_version?: string | null
          brand?: string
          cached?: boolean | null
          collation_id?: string | null
          collected_at?: string
          copy?: string
          cost_basis?: string | null
          created_at?: string
          elapsed_ms?: number | null
          end_date?: string | null
          error?: string | null
          extracted?: boolean
          family: string
          frames?: Json
          headline?: string
          id?: string
          image_url?: string | null
          input_tokens?: number | null
          kind?: string
          media_hash?: string | null
          media_url?: string | null
          model?: string | null
          ocr?: string
          position?: number
          processing_since?: string | null
          run_id: string
          sampled_times?: Json | null
          source?: string
          start_date?: string | null
          status?: string
          storage_path?: string | null
          transcript?: string
          updated_at?: string
          url?: string | null
          visual_notes?: string
          visual_samples?: number | null
          visual_version?: string | null
          warning?: string | null
          workspace_id: string
        }
        Update: {
          active?: boolean | null
          ad_key?: string
          analysis_cost_usd?: number | null
          analysis_provider?: string | null
          analysis_version?: string | null
          brand?: string
          cached?: boolean | null
          collation_id?: string | null
          collected_at?: string
          copy?: string
          cost_basis?: string | null
          created_at?: string
          elapsed_ms?: number | null
          end_date?: string | null
          error?: string | null
          extracted?: boolean
          family?: string
          frames?: Json
          headline?: string
          id?: string
          image_url?: string | null
          input_tokens?: number | null
          kind?: string
          media_hash?: string | null
          media_url?: string | null
          model?: string | null
          ocr?: string
          position?: number
          processing_since?: string | null
          run_id?: string
          sampled_times?: Json | null
          source?: string
          start_date?: string | null
          status?: string
          storage_path?: string | null
          transcript?: string
          updated_at?: string
          url?: string | null
          visual_notes?: string
          visual_samples?: number | null
          visual_version?: string | null
          warning?: string | null
          workspace_id?: string
        }
      }
      ad_researcher_briefs: {
        Row: {
          beats: string[]
          cost_usd: number | null
          created_at: string
          hook: string
          id: string
          kind: string
          position: number
          review: Json | null
          run_id: string
          source_ad_id: string | null
          source_ad_key: string | null
          title: string
          workspace_id: string
        }
        Insert: {
          beats?: string[]
          cost_usd?: number | null
          created_at?: string
          hook: string
          id?: string
          kind: string
          position?: number
          review?: Json | null
          run_id: string
          source_ad_id?: string | null
          source_ad_key?: string | null
          title: string
          workspace_id: string
        }
        Update: {
          beats?: string[]
          cost_usd?: number | null
          created_at?: string
          hook?: string
          id?: string
          kind?: string
          position?: number
          review?: Json | null
          run_id?: string
          source_ad_id?: string | null
          source_ad_key?: string | null
          title?: string
          workspace_id?: string
        }
      }
      ad_researcher_cache: {
        Row: {
          created_at: string
          fingerprint: string
          result: Json
          workspace_id: string
        }
        Insert: {
          created_at?: string
          fingerprint: string
          result: Json
          workspace_id: string
        }
        Update: {
          created_at?: string
          fingerprint?: string
          result?: Json
          workspace_id?: string
        }
      }
      ad_researcher_labels: {
        Row: {
          ad_id: string
          confidence: number
          dimension: string
          value: string
          workspace_id: string
        }
        Insert: {
          ad_id: string
          confidence: number
          dimension: string
          value: string
          workspace_id: string
        }
        Update: {
          ad_id?: string
          confidence?: number
          dimension?: string
          value?: string
          workspace_id?: string
        }
      }
      ad_researcher_runs: {
        Row: {
          apify_budget_usd: number | null
          apify_cost_usd: number | null
          apify_dataset_id: string | null
          apify_imported: number
          apify_input: Json | null
          apify_launch_pending: boolean
          apify_run_id: string | null
          apify_status: string | null
          apify_waiting_since: string | null
          brand: Json
          brief_cursor: number
          created_at: string
          created_by: string | null
          error: string | null
          id: string
          jev_cost_usd: number
          job: string | null
          lease_owner: string | null
          lease_until: string | null
          log: Json
          name: string
          source: string
          status: string
          steps: number
          unknown_cost_requests: number
          updated_at: string
          workspace_id: string
        }
        Insert: {
          apify_budget_usd?: number | null
          apify_cost_usd?: number | null
          apify_dataset_id?: string | null
          apify_imported?: number
          apify_input?: Json | null
          apify_launch_pending?: boolean
          apify_run_id?: string | null
          apify_status?: string | null
          apify_waiting_since?: string | null
          brand?: Json
          brief_cursor?: number
          created_at?: string
          created_by?: string | null
          error?: string | null
          id?: string
          jev_cost_usd?: number
          job?: string | null
          lease_owner?: string | null
          lease_until?: string | null
          log?: Json
          name: string
          source: string
          status?: string
          steps?: number
          unknown_cost_requests?: number
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          apify_budget_usd?: number | null
          apify_cost_usd?: number | null
          apify_dataset_id?: string | null
          apify_imported?: number
          apify_input?: Json | null
          apify_launch_pending?: boolean
          apify_run_id?: string | null
          apify_status?: string | null
          apify_waiting_since?: string | null
          brand?: Json
          brief_cursor?: number
          created_at?: string
          created_by?: string | null
          error?: string | null
          id?: string
          jev_cost_usd?: number
          job?: string | null
          lease_owner?: string | null
          lease_until?: string | null
          log?: Json
          name?: string
          source?: string
          status?: string
          steps?: number
          unknown_cost_requests?: number
          updated_at?: string
          workspace_id?: string
        }
      }
    }
  }
}
