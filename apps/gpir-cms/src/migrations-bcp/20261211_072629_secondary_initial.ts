import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`users_sessions\` (
      \`_order\` integer NOT NULL,
      \`_parent_id\` text(36) NOT NULL,
      \`id\` text PRIMARY KEY NOT NULL,
      \`created_at\` text,
      \`expires_at\` text NOT NULL,
      FOREIGN KEY (\`_parent_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`users_sessions_order_idx\` ON \`users_sessions\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`users_sessions_parent_id_idx\` ON \`users_sessions\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`users\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`role\` text DEFAULT 'editor' NOT NULL,
      \`display_name\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`enable_a_p_i_key\` integer,
      \`api_key\` text,
      \`api_key_index\` text,
      \`email\` text NOT NULL,
      \`reset_password_token\` text,
      \`reset_password_expiration\` text,
      \`salt\` text,
      \`hash\` text,
      \`reset_password_requested_at\` text,
      \`login_attempts\` numeric DEFAULT 0,
      \`lock_until\` text
  );
  `)
  await db.run(sql`CREATE INDEX \`users_updated_at_idx\` ON \`users\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`users_created_at_idx\` ON \`users\` (\`created_at\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`users_email_idx\` ON \`users\` (\`email\`);`)
  await db.run(sql`CREATE TABLE \`regions\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`canonical_id\` text NOT NULL,
      \`contentful_source_id\` text,
      \`name\` text NOT NULL,
      \`slug\` text NOT NULL,
      \`canonical_url\` text,
      \`status\` text DEFAULT 'ACTIVE' NOT NULL,
      \`source_model\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`regions_canonical_id_idx\` ON \`regions\` (\`canonical_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`regions_contentful_source_id_idx\` ON \`regions\` (\`contentful_source_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`regions_slug_idx\` ON \`regions\` (\`slug\`);`)
  await db.run(sql`CREATE INDEX \`regions_updated_at_idx\` ON \`regions\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`regions_created_at_idx\` ON \`regions\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`countries\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`canonical_id\` text NOT NULL,
      \`contentful_source_id\` text,
      \`name\` text NOT NULL,
      \`slug\` text NOT NULL,
      \`iso2\` text,
      \`iso3\` text,
      \`region_id\` text(36) NOT NULL,
      \`canonical_url\` text,
      \`status\` text DEFAULT 'COMING_SOON' NOT NULL,
      \`source_model\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      FOREIGN KEY (\`region_id\`) REFERENCES \`regions\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`countries_canonical_id_idx\` ON \`countries\` (\`canonical_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`countries_contentful_source_id_idx\` ON \`countries\` (\`contentful_source_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`countries_slug_idx\` ON \`countries\` (\`slug\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`countries_iso2_idx\` ON \`countries\` (\`iso2\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`countries_iso3_idx\` ON \`countries\` (\`iso3\`);`)
  await db.run(sql`CREATE INDEX \`countries_region_idx\` ON \`countries\` (\`region_id\`);`)
  await db.run(sql`CREATE INDEX \`countries_updated_at_idx\` ON \`countries\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`countries_created_at_idx\` ON \`countries\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`chapters\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`canonical_id\` text NOT NULL,
      \`contentful_source_id\` text,
      \`title\` text NOT NULL,
      \`slug\` text NOT NULL,
      \`canonical_url\` text NOT NULL,
      \`publication_state\` text DEFAULT 'DRAFT' NOT NULL,
      \`parent_publication_id\` text,
      \`source_model\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`chapters_canonical_id_idx\` ON \`chapters\` (\`canonical_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`chapters_contentful_source_id_idx\` ON \`chapters\` (\`contentful_source_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`chapters_slug_idx\` ON \`chapters\` (\`slug\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`chapters_canonical_url_idx\` ON \`chapters\` (\`canonical_url\`);`)
  await db.run(sql`CREATE INDEX \`chapters_parent_publication_id_idx\` ON \`chapters\` (\`parent_publication_id\`);`)
  await db.run(sql`CREATE INDEX \`chapters_updated_at_idx\` ON \`chapters\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`chapters_created_at_idx\` ON \`chapters\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`_chapters_v\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`parent_id\` text(36),
      \`version_canonical_id\` text NOT NULL,
      \`version_contentful_source_id\` text,
      \`version_title\` text NOT NULL,
      \`version_slug\` text NOT NULL,
      \`version_canonical_url\` text NOT NULL,
      \`version_publication_state\` text DEFAULT 'DRAFT' NOT NULL,
      \`version_parent_publication_id\` text,
      \`version_source_model\` text,
      \`version_updated_at\` text,
      \`version_created_at\` text,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      FOREIGN KEY (\`parent_id\`) REFERENCES \`chapters\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_chapters_v_parent_idx\` ON \`_chapters_v\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_version_version_canonical_id_idx\` ON \`_chapters_v\` (\`version_canonical_id\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_version_version_contentful_source_id_idx\` ON \`_chapters_v\` (\`version_contentful_source_id\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_version_version_slug_idx\` ON \`_chapters_v\` (\`version_slug\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_version_version_canonical_url_idx\` ON \`_chapters_v\` (\`version_canonical_url\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_version_version_parent_publication_id_idx\` ON \`_chapters_v\` (\`version_parent_publication_id\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_version_version_updated_at_idx\` ON \`_chapters_v\` (\`version_updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_version_version_created_at_idx\` ON \`_chapters_v\` (\`version_created_at\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_created_at_idx\` ON \`_chapters_v\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`_chapters_v_updated_at_idx\` ON \`_chapters_v\` (\`updated_at\`);`)
  await db.run(sql`CREATE TABLE \`editorial_metadata\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`source_record_key\` text NOT NULL,
      \`contentful_entry_id\` text,
      \`source_validation_summary\` text NOT NULL,
      \`legacy_source_url\` text,
      \`source_hash\` text,
      \`retrieved_at\` text,
      \`migration_status\` text,
      \`migration_batch_id\` text,
      \`source_payload\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`editorial_metadata_source_record_key_idx\` ON \`editorial_metadata\` (\`source_record_key\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`editorial_metadata_contentful_entry_id_idx\` ON \`editorial_metadata\` (\`contentful_entry_id\`);`)
  await db.run(sql`CREATE INDEX \`editorial_metadata_source_hash_idx\` ON \`editorial_metadata\` (\`source_hash\`);`)
  await db.run(sql`CREATE INDEX \`editorial_metadata_migration_batch_id_idx\` ON \`editorial_metadata\` (\`migration_batch_id\`);`)
  await db.run(sql`CREATE INDEX \`editorial_metadata_updated_at_idx\` ON \`editorial_metadata\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`editorial_metadata_created_at_idx\` ON \`editorial_metadata\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`_editorial_metadata_v\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`parent_id\` text(36),
      \`version_source_record_key\` text NOT NULL,
      \`version_contentful_entry_id\` text,
      \`version_source_validation_summary\` text NOT NULL,
      \`version_legacy_source_url\` text,
      \`version_source_hash\` text,
      \`version_retrieved_at\` text,
      \`version_migration_status\` text,
      \`version_migration_batch_id\` text,
      \`version_source_payload\` text,
      \`version_updated_at\` text,
      \`version_created_at\` text,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      FOREIGN KEY (\`parent_id\`) REFERENCES \`editorial_metadata\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_parent_idx\` ON \`_editorial_metadata_v\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_version_version_source_record_key_idx\` ON \`_editorial_metadata_v\` (\`version_source_record_key\`);`)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_version_version_contentful_entry_i_idx\` ON \`_editorial_metadata_v\` (\`version_contentful_entry_id\`);`)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_version_version_source_hash_idx\` ON \`_editorial_metadata_v\` (\`version_source_hash\`);`)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_version_version_migration_batch_id_idx\` ON \`_editorial_metadata_v\` (\`version_migration_batch_id\`);`)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_version_version_updated_at_idx\` ON \`_editorial_metadata_v\` (\`version_updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_version_version_created_at_idx\` ON \`_editorial_metadata_v\` (\`version_created_at\`);`)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_created_at_idx\` ON \`_editorial_metadata_v\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`_editorial_metadata_v_updated_at_idx\` ON \`_editorial_metadata_v\` (\`updated_at\`);`)
  await db.run(sql`CREATE TABLE \`media\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`alt\` text NOT NULL,
      \`contentful_asset_id\` text,
      \`source_sha256\` text,
      \`source_url\` text,
      \`source_filename\` text,
      \`source_metadata\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`url\` text,
      \`thumbnail_u_r_l\` text,
      \`filename\` text,
      \`mime_type\` text,
      \`filesize\` numeric,
      \`width\` numeric,
      \`height\` numeric,
      \`focal_x\` numeric,
      \`focal_y\` numeric
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`media_contentful_asset_id_idx\` ON \`media\` (\`contentful_asset_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`media_source_sha256_idx\` ON \`media\` (\`source_sha256\`);`)
  await db.run(sql`CREATE INDEX \`media_updated_at_idx\` ON \`media\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`media_created_at_idx\` ON \`media\` (\`created_at\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`media_filename_idx\` ON \`media\` (\`filename\`);`)
  await db.run(sql`CREATE TABLE \`research_publications\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`gpir_publication_id\` text,
      \`edition_lineage_id\` text,
      \`supabase_record_id\` text,
      \`contentful_entry_id\` text,
      \`publication_status\` text DEFAULT 'CURRENT',
      \`access_class\` text,
      \`validation_status\` text DEFAULT 'WARN',
      \`migration_status\` text DEFAULT 'IMPORTED',
      \`publication_title\` text,
      \`slug\` text,
      \`publication_type\` text,
      \`canonical_url_candidate\` text,
      \`canonical_url\` text,
      \`publication_date\` text,
      \`data_cut_off_date\` text,
      \`edition_label\` text,
      \`executive_summary\` text,
      \`editorial_body\` text,
      \`contentful_source_body\` text,
      \`region_label\` text,
      \`country_market\` text,
      \`direction_scope\` text,
      \`use_case_payment_category\` text,
      \`dashboard_asset_id\` text(36),
      \`editorial_metadata_id\` text(36),
      \`legacy_source_url\` text,
      \`source_validation_summary\` text,
      \`source_hash\` text,
      \`source_lineage\` text DEFAULT '{}',
      \`contentful_source_record\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`_status\` text DEFAULT 'draft',
      FOREIGN KEY (\`dashboard_asset_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE set null,
      FOREIGN KEY (\`editorial_metadata_id\`) REFERENCES \`editorial_metadata\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`research_publications_gpir_publication_id_idx\` ON \`research_publications\` (\`gpir_publication_id\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_edition_lineage_id_idx\` ON \`research_publications\` (\`edition_lineage_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`research_publications_supabase_record_id_idx\` ON \`research_publications\` (\`supabase_record_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`research_publications_contentful_entry_id_idx\` ON \`research_publications\` (\`contentful_entry_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`research_publications_slug_idx\` ON \`research_publications\` (\`slug\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`research_publications_canonical_url_candidate_idx\` ON \`research_publications\` (\`canonical_url_candidate\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`research_publications_canonical_url_idx\` ON \`research_publications\` (\`canonical_url\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_dashboard_asset_idx\` ON \`research_publications\` (\`dashboard_asset_id\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_editorial_metadata_idx\` ON \`research_publications\` (\`editorial_metadata_id\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_source_hash_idx\` ON \`research_publications\` (\`source_hash\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_updated_at_idx\` ON \`research_publications\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_created_at_idx\` ON \`research_publications\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`research_publications__status_idx\` ON \`research_publications\` (\`_status\`);`)
  await db.run(sql`CREATE TABLE \`research_publications_rels\` (
      \`id\` integer PRIMARY KEY NOT NULL,
      \`order\` integer,
      \`parent_id\` text(36) NOT NULL,
      \`path\` text NOT NULL,
      \`regions_id\` text(36),
      \`countries_id\` text(36),
      \`chapters_id\` text(36),
      FOREIGN KEY (\`parent_id\`) REFERENCES \`research_publications\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`regions_id\`) REFERENCES \`regions\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`countries_id\`) REFERENCES \`countries\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`chapters_id\`) REFERENCES \`chapters\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`research_publications_rels_order_idx\` ON \`research_publications_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_rels_parent_idx\` ON \`research_publications_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_rels_path_idx\` ON \`research_publications_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_rels_regions_id_idx\` ON \`research_publications_rels\` (\`regions_id\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_rels_countries_id_idx\` ON \`research_publications_rels\` (\`countries_id\`);`)
  await db.run(sql`CREATE INDEX \`research_publications_rels_chapters_id_idx\` ON \`research_publications_rels\` (\`chapters_id\`);`)
  await db.run(sql`CREATE TABLE \`_research_publications_v\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`parent_id\` text(36),
      \`version_gpir_publication_id\` text,
      \`version_edition_lineage_id\` text,
      \`version_supabase_record_id\` text,
      \`version_contentful_entry_id\` text,
      \`version_publication_status\` text DEFAULT 'CURRENT',
      \`version_access_class\` text,
      \`version_validation_status\` text DEFAULT 'WARN',
      \`version_migration_status\` text DEFAULT 'IMPORTED',
      \`version_publication_title\` text,
      \`version_slug\` text,
      \`version_publication_type\` text,
      \`version_canonical_url_candidate\` text,
      \`version_canonical_url\` text,
      \`version_publication_date\` text,
      \`version_data_cut_off_date\` text,
      \`version_edition_label\` text,
      \`version_executive_summary\` text,
      \`version_editorial_body\` text,
      \`version_contentful_source_body\` text,
      \`version_region_label\` text,
      \`version_country_market\` text,
      \`version_direction_scope\` text,
      \`version_use_case_payment_category\` text,
      \`version_dashboard_asset_id\` text(36),
      \`version_editorial_metadata_id\` text(36),
      \`version_legacy_source_url\` text,
      \`version_source_validation_summary\` text,
      \`version_source_hash\` text,
      \`version_source_lineage\` text DEFAULT '{}',
      \`version_contentful_source_record\` text,
      \`version_updated_at\` text,
      \`version_created_at\` text,
      \`version__status\` text DEFAULT 'draft',
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`latest\` integer,
      FOREIGN KEY (\`parent_id\`) REFERENCES \`research_publications\`(\`id\`) ON UPDATE no action ON DELETE set null,
      FOREIGN KEY (\`version_dashboard_asset_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE set null,
      FOREIGN KEY (\`version_editorial_metadata_id\`) REFERENCES \`editorial_metadata\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_research_publications_v_parent_idx\` ON \`_research_publications_v\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_gpir_publicatio_idx\` ON \`_research_publications_v\` (\`version_gpir_publication_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_edition_lineage_idx\` ON \`_research_publications_v\` (\`version_edition_lineage_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_supabase_record_idx\` ON \`_research_publications_v\` (\`version_supabase_record_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_contentful_entr_idx\` ON \`_research_publications_v\` (\`version_contentful_entry_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_slug_idx\` ON \`_research_publications_v\` (\`version_slug\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_canonical_url_c_idx\` ON \`_research_publications_v\` (\`version_canonical_url_candidate\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_canonical_url_idx\` ON \`_research_publications_v\` (\`version_canonical_url\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_dashboard_asset_idx\` ON \`_research_publications_v\` (\`version_dashboard_asset_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_editorial_metad_idx\` ON \`_research_publications_v\` (\`version_editorial_metadata_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_source_hash_idx\` ON \`_research_publications_v\` (\`version_source_hash\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_updated_at_idx\` ON \`_research_publications_v\` (\`version_updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version_created_at_idx\` ON \`_research_publications_v\` (\`version_created_at\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_version_version__status_idx\` ON \`_research_publications_v\` (\`version__status\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_created_at_idx\` ON \`_research_publications_v\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_updated_at_idx\` ON \`_research_publications_v\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_latest_idx\` ON \`_research_publications_v\` (\`latest\`);`)
  await db.run(sql`CREATE TABLE \`_research_publications_v_rels\` (
      \`id\` integer PRIMARY KEY NOT NULL,
      \`order\` integer,
      \`parent_id\` text(36) NOT NULL,
      \`path\` text NOT NULL,
      \`regions_id\` text(36),
      \`countries_id\` text(36),
      \`chapters_id\` text(36),
      FOREIGN KEY (\`parent_id\`) REFERENCES \`_research_publications_v\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`regions_id\`) REFERENCES \`regions\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`countries_id\`) REFERENCES \`countries\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`chapters_id\`) REFERENCES \`chapters\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_research_publications_v_rels_order_idx\` ON \`_research_publications_v_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_rels_parent_idx\` ON \`_research_publications_v_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_rels_path_idx\` ON \`_research_publications_v_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_rels_regions_id_idx\` ON \`_research_publications_v_rels\` (\`regions_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_rels_countries_id_idx\` ON \`_research_publications_v_rels\` (\`countries_id\`);`)
  await db.run(sql`CREATE INDEX \`_research_publications_v_rels_chapters_id_idx\` ON \`_research_publications_v_rels\` (\`chapters_id\`);`)
  await db.run(sql`CREATE TABLE \`release_events\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`artifact_id\` text NOT NULL,
      \`mode\` text NOT NULL,
      \`record_count\` numeric NOT NULL,
      \`artifact_sha256\` text NOT NULL,
      \`signing_key_id\` text NOT NULL,
      \`actor_id\` text NOT NULL,
      \`summary\` text NOT NULL,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`release_events_artifact_id_idx\` ON \`release_events\` (\`artifact_id\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`release_events_artifact_sha256_idx\` ON \`release_events\` (\`artifact_sha256\`);`)
  await db.run(sql`CREATE INDEX \`release_events_updated_at_idx\` ON \`release_events\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`release_events_created_at_idx\` ON \`release_events\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`payload_kv\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`key\` text NOT NULL,
      \`data\` text NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`payload_kv_key_idx\` ON \`payload_kv\` (\`key\`);`)
  await db.run(sql`CREATE TABLE \`payload_locked_documents\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`global_slug\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_global_slug_idx\` ON \`payload_locked_documents\` (\`global_slug\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_updated_at_idx\` ON \`payload_locked_documents\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_created_at_idx\` ON \`payload_locked_documents\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`payload_locked_documents_rels\` (
      \`id\` integer PRIMARY KEY NOT NULL,
      \`order\` integer,
      \`parent_id\` text(36) NOT NULL,
      \`path\` text NOT NULL,
      \`users_id\` text(36),
      \`regions_id\` text(36),
      \`countries_id\` text(36),
      \`chapters_id\` text(36),
      \`editorial_metadata_id\` text(36),
      \`media_id\` text(36),
      \`research_publications_id\` text(36),
      \`release_events_id\` text(36),
      FOREIGN KEY (\`parent_id\`) REFERENCES \`payload_locked_documents\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`users_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`regions_id\`) REFERENCES \`regions\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`countries_id\`) REFERENCES \`countries\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`chapters_id\`) REFERENCES \`chapters\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`editorial_metadata_id\`) REFERENCES \`editorial_metadata\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`media_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`research_publications_id\`) REFERENCES \`research_publications\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`release_events_id\`) REFERENCES \`release_events\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_order_idx\` ON \`payload_locked_documents_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_parent_idx\` ON \`payload_locked_documents_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_path_idx\` ON \`payload_locked_documents_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_users_id_idx\` ON \`payload_locked_documents_rels\` (\`users_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_regions_id_idx\` ON \`payload_locked_documents_rels\` (\`regions_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_countries_id_idx\` ON \`payload_locked_documents_rels\` (\`countries_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_chapters_id_idx\` ON \`payload_locked_documents_rels\` (\`chapters_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_editorial_metadata_id_idx\` ON \`payload_locked_documents_rels\` (\`editorial_metadata_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_media_id_idx\` ON \`payload_locked_documents_rels\` (\`media_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_research_publications_id_idx\` ON \`payload_locked_documents_rels\` (\`research_publications_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_release_events_id_idx\` ON \`payload_locked_documents_rels\` (\`release_events_id\`);`)
  await db.run(sql`CREATE TABLE \`payload_preferences\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`key\` text,
      \`value\` text,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE INDEX \`payload_preferences_key_idx\` ON \`payload_preferences\` (\`key\`);`)
  await db.run(sql`CREATE INDEX \`payload_preferences_updated_at_idx\` ON \`payload_preferences\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`payload_preferences_created_at_idx\` ON \`payload_preferences\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`payload_preferences_rels\` (
      \`id\` integer PRIMARY KEY NOT NULL,
      \`order\` integer,
      \`parent_id\` text(36) NOT NULL,
      \`path\` text NOT NULL,
      \`users_id\` text(36),
      FOREIGN KEY (\`parent_id\`) REFERENCES \`payload_preferences\`(\`id\`) ON UPDATE no action ON DELETE cascade,
      FOREIGN KEY (\`users_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`payload_preferences_rels_order_idx\` ON \`payload_preferences_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`payload_preferences_rels_parent_idx\` ON \`payload_preferences_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_preferences_rels_path_idx\` ON \`payload_preferences_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`payload_preferences_rels_users_id_idx\` ON \`payload_preferences_rels\` (\`users_id\`);`)
  await db.run(sql`CREATE TABLE \`payload_migrations\` (
      \`id\` text(36) PRIMARY KEY NOT NULL,
      \`name\` text,
      \`batch\` numeric,
      \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
      \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE INDEX \`payload_migrations_updated_at_idx\` ON \`payload_migrations\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`payload_migrations_created_at_idx\` ON \`payload_migrations\` (\`created_at\`);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE \`users_sessions\`;`)
  await db.run(sql`DROP TABLE \`users\`;`)
  await db.run(sql`DROP TABLE \`regions\`;`)
  await db.run(sql`DROP TABLE \`countries\`;`)
  await db.run(sql`DROP TABLE \`chapters\`;`)
  await db.run(sql`DROP TABLE \`_chapters_v\`;`)
  await db.run(sql`DROP TABLE \`editorial_metadata\`;`)
  await db.run(sql`DROP TABLE \`_editorial_metadata_v\`;`)
  await db.run(sql`DROP TABLE \`media\`;`)
  await db.run(sql`DROP TABLE \`research_publications\`;`)
  await db.run(sql`DROP TABLE \`research_publications_rels\`;`)
  await db.run(sql`DROP TABLE \`_research_publications_v\`;`)
  await db.run(sql`DROP TABLE \`_research_publications_v_rels\`;`)
  await db.run(sql`DROP TABLE \`release_events\`;`)
  await db.run(sql`DROP TABLE \`payload_kv\`;`)
  await db.run(sql`DROP TABLE \`payload_locked_documents\`;`)
  await db.run(sql`DROP TABLE \`payload_locked_documents_rels\`;`)
  await db.run(sql`DROP TABLE \`payload_preferences\`;`)
  await db.run(sql`DROP TABLE \`payload_preferences_rels\`;`)
  await db.run(sql`DROP TABLE \`payload_migrations\`;`)
}
