// Hand-written Postgres schema types for the typed Supabase client. We extend
// this table-by-table as each phase lands its tables (matching
// docs/supabase-schema.md). Keeping it hand-written (rather than generated)
// avoids a codegen step; the trade-off is we update it when the schema changes.

export type Role = 'user' | 'admin';

// JSON column values. The rich app aggregates (Song, Setlist) are stored in
// `content` jsonb columns; we cast to/from the app types at the repo boundary.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string | null;
          display_name: string | null;
          role: Role;
          marketing_opt_in: boolean;
          created_at: string;
        };
        // id comes from auth.users; display_name/role default server-side.
        Insert: {
          id: string;
          email?: string | null;
          display_name?: string | null;
          role?: Role;
          marketing_opt_in?: boolean;
          created_at?: string;
        };
        Update: {
          email?: string | null;
          display_name?: string | null;
          // role changes are guarded server-side (admins only).
          role?: Role;
          marketing_opt_in?: boolean;
        };
        Relationships: [];
      };
      // A song is EITHER personal (owner_id) OR paid bundle content (bundle_id).
      // The full app Song aggregate lives in `content`; `title` is mirrored.
      songs: {
        Row: {
          id: string;
          owner_id: string | null;
          bundle_id: string | null;
          title: string;
          content: Json;
          created_at: string;
          /** Shared Library song (approved submission): readable by everyone. */
          is_library: boolean;
          /** The submitter's song id a Library song was approved from. */
          origin_song_id: string | null;
        };
        Insert: {
          id: string;
          owner_id?: string | null;
          bundle_id?: string | null;
          title: string;
          content?: Json;
          created_at?: string;
          is_library?: boolean;
          origin_song_id?: string | null;
        };
        Update: {
          owner_id?: string | null;
          bundle_id?: string | null;
          title?: string;
          content?: Json;
          is_library?: boolean;
          origin_song_id?: string | null;
        };
        Relationships: [];
      };
      // A snapshot of a user's (or guest's) song submitted for the Library.
      song_submissions: {
        Row: {
          id: string;
          song_id: string;
          submitter_id: string | null;
          title: string;
          artist: string | null;
          content: Json;
          status: SubmissionStatus;
          library_song_id: string | null;
          reviewed_by: string | null;
          reviewed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          song_id: string;
          submitter_id?: string | null;
          title: string;
          artist?: string | null;
          content: Json;
          status?: SubmissionStatus;
        };
        Update: {
          title?: string;
          artist?: string | null;
          content?: Json;
          status?: SubmissionStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
        };
        Relationships: [];
      };
      submission_comments: {
        Row: {
          id: string;
          submission_id: string;
          author_id: string;
          body: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          submission_id: string;
          author_id: string;
          body: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      // JSON aggregate: the full app Setlist (incl. entries[]) lives in `content`.
      setlists: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          description: string | null;
          content: Json;
          created_at: string;
        };
        Insert: {
          id: string;
          user_id: string;
          title: string;
          description?: string | null;
          content?: Json;
          created_at?: string;
        };
        Update: {
          title?: string;
          description?: string | null;
          content?: Json;
        };
        Relationships: [];
      };
      riffs: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          content: Json;
          shared: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          user_id: string;
          title: string;
          content?: Json;
          shared?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string;
          content?: Json;
          shared?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      song_notes: {
        Row: {
          id: string;
          user_id: string;
          song_id: string;
          body: string;
          is_public: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          song_id: string;
          body?: string;
          is_public?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          body?: string;
          is_public?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      bundles: {
        Row: {
          id: string;
          title: string;
          description: string | null;
          price_cents: number;
          square_link_url: string | null;
          is_active: boolean;
          created_at: string;
          /** A bundle is a group: 'public' = everyone incl. guests; 'restricted' = needs access. */
          visibility: 'public' | 'restricted';
          /** Shown in the Store. */
          listed: boolean;
          /** The built-in "Everyone" group (approvals go here by default). */
          is_default: boolean;
        };
        Insert: {
          id?: string;
          title: string;
          description?: string | null;
          price_cents?: number;
          square_link_url?: string | null;
          is_active?: boolean;
          created_at?: string;
          visibility?: 'public' | 'restricted';
          listed?: boolean;
        };
        Update: {
          title?: string;
          description?: string | null;
          price_cents?: number;
          square_link_url?: string | null;
          is_active?: boolean;
          visibility?: 'public' | 'restricted';
          listed?: boolean;
        };
        Relationships: [];
      };
      // Song ↔ group links (many-to-many).
      bundle_songs: {
        Row: { bundle_id: string; song_id: string; added_at: string };
        Insert: { bundle_id: string; song_id: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      // One secret share token per group (admin-only).
      group_links: {
        Row: { bundle_id: string; token: string; created_at: string };
        Insert: { bundle_id: string; token: string };
        Update: { token?: string };
        Relationships: [];
      };
      entitlements: {
        Row: {
          id: string;
          user_id: string;
          bundle_id: string;
          source: 'purchase' | 'code' | 'admin_grant' | 'link';
          granted_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          bundle_id: string;
          source: 'purchase' | 'code' | 'admin_grant' | 'link';
          granted_at?: string;
        };
        Update: {
          source?: 'purchase' | 'code' | 'admin_grant' | 'link';
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          user_id: string;
          type: 'purchase' | 'code' | 'admin_grant';
          title: string;
          body: string | null;
          bundle_id: string | null;
          read_at: string | null;
          created_at: string;
        };
        // Inserts come from Edge Functions (service role) or an admin grant;
        // user_id/type/title are always supplied.
        Insert: {
          id?: string;
          user_id: string;
          type: 'purchase' | 'code' | 'admin_grant';
          title: string;
          body?: string | null;
          bundle_id?: string | null;
          read_at?: string | null;
          created_at?: string;
        };
        Update: {
          read_at?: string | null;
        };
        Relationships: [];
      };
      purchases: {
        Row: {
          id: string;
          user_id: string;
          bundle_id: string;
          square_payment_id: string | null;
          amount_cents: number | null;
          status: string;
          created_at: string;
        };
        // Written only by the square-webhook Edge Function (service role).
        Insert: {
          id?: string;
          user_id: string;
          bundle_id: string;
          square_payment_id?: string | null;
          amount_cents?: number | null;
          status?: string;
          created_at?: string;
        };
        Update: {
          status?: string;
        };
        Relationships: [];
      };
      access_codes: {
        Row: {
          code: string;
          bundle_id: string;
          redeemed_by: string | null;
          redeemed_at: string | null;
          created_at: string;
        };
        Insert: {
          code: string;
          bundle_id: string;
          redeemed_by?: string | null;
          redeemed_at?: string | null;
          created_at?: string;
        };
        Update: {
          redeemed_by?: string | null;
          redeemed_at?: string | null;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      is_admin: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      storefront_bundles: {
        Args: Record<string, never>;
        Returns: {
          id: string;
          title: string;
          description: string | null;
          price_cents: number;
          square_link_url: string | null;
          song_count: number;
        }[];
      };
      bundle_song_titles: {
        Args: { p_bundle_id: string };
        Returns: { id: string; title: string }[];
      };
      approve_submission: {
        Args: { p_id: string; p_bundle_ids?: string[] };
        Returns: string;
      };
      group_by_token: {
        Args: { p_token: string };
        Returns: {
          group_id: string;
          group_title: string;
          group_description: string | null;
          song_id: string | null;
          song_title: string | null;
          content: Json | null;
        }[];
      };
      join_group_by_token: {
        Args: { p_token: string };
        Returns: string;
      };
      submission_statuses: {
        Args: { p_ids: string[] };
        Returns: { id: string; song_id: string; status: SubmissionStatus; updated_at: string }[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

export type SubmissionStatus = 'pending' | 'changes_requested' | 'approved' | 'denied';
export type SubmissionRow = Database['public']['Tables']['song_submissions']['Row'];
export type SubmissionCommentRow = Database['public']['Tables']['submission_comments']['Row'];
export type Profile = Database['public']['Tables']['profiles']['Row'];
export type NotificationRow = Database['public']['Tables']['notifications']['Row'];
export type SongNoteRow = Database['public']['Tables']['song_notes']['Row'];
export type Bundle = Database['public']['Tables']['bundles']['Row'];
export type Entitlement = Database['public']['Tables']['entitlements']['Row'];
export type Purchase = Database['public']['Tables']['purchases']['Row'];
export type AccessCode = Database['public']['Tables']['access_codes']['Row'];
export type StorefrontBundle =
  Database['public']['Functions']['storefront_bundles']['Returns'][number];
export type BundleSongTitle =
  Database['public']['Functions']['bundle_song_titles']['Returns'][number];
