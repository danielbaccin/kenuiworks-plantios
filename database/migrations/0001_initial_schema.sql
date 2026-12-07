-- Migration: 0001_initial_schema
-- PostgreSQL 13+
-- Execute against the dedicated kenuiworks_plantios database.
-- This migration creates application tables only; it does not create roles or databases.

BEGIN;

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(160) NOT NULL,
  email VARCHAR(254) NOT NULL,
  password_hash TEXT,
  system_role VARCHAR(30) NOT NULL DEFAULT 'user'
    CHECK (system_role IN ('admin', 'user')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX users_email_lower_uq ON users (LOWER(email));

CREATE TABLE nuclei (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(160) NOT NULL,
  slug VARCHAR(100) NOT NULL,
  city VARCHAR(120) NOT NULL,
  state CHAR(2) NOT NULL DEFAULT 'CE',
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT nuclei_slug_uq UNIQUE (slug)
);

CREATE TABLE nucleus_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nucleus_id UUID NOT NULL REFERENCES nuclei(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role VARCHAR(30) NOT NULL CHECK (role IN ('monitor', 'collaborator')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT nucleus_members_nucleus_user_uq UNIQUE (nucleus_id, user_id),
  CONSTRAINT nucleus_members_id_nucleus_user_uq UNIQUE (id, nucleus_id, user_id)
);

-- At most one active monitor per nucleus. The application must ensure that
-- every active nucleus has exactly one active monitor in its creation transaction.
CREATE UNIQUE INDEX nucleus_one_active_monitor_uq
  ON nucleus_members (nucleus_id)
  WHERE role = 'monitor' AND is_active = TRUE;

CREATE INDEX nucleus_members_user_idx ON nucleus_members (user_id, is_active);

CREATE TABLE sectors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nucleus_id UUID NOT NULL REFERENCES nuclei(id) ON DELETE RESTRICT,
  name VARCHAR(160) NOT NULL,
  description TEXT,
  responsible_user_id UUID,
  latitude NUMERIC(10, 7),
  longitude NUMERIC(10, 7),
  location_notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sectors_latitude_ck CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  CONSTRAINT sectors_longitude_ck CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  CONSTRAINT sectors_responsible_member_fk
    FOREIGN KEY (nucleus_id, responsible_user_id)
    REFERENCES nucleus_members (nucleus_id, user_id)
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX sectors_name_per_nucleus_uq
  ON sectors (nucleus_id, LOWER(name));

CREATE INDEX sectors_nucleus_idx ON sectors (nucleus_id, is_active);

CREATE TABLE plant_species (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  common_name VARCHAR(160) NOT NULL,
  scientific_name VARCHAR(200),
  category VARCHAR(30) NOT NULL DEFAULT 'other'
    CHECK (category IN ('main', 'companion', 'other')),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX plant_species_common_scientific_uq
  ON plant_species (LOWER(common_name), COALESCE(LOWER(scientific_name), ''));

CREATE TABLE media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_name VARCHAR(100) NOT NULL,
  object_key TEXT NOT NULL,
  original_name VARCHAR(255),
  content_type VARCHAR(120) NOT NULL,
  size_bytes BIGINT,
  visibility VARCHAR(20) NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'public')),
  uploaded_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT media_assets_bucket_object_uq UNIQUE (bucket_name, object_key),
  CONSTRAINT media_assets_size_ck CHECK (size_bytes IS NULL OR size_bytes >= 0)
);

CREATE TABLE plants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id UUID NOT NULL REFERENCES sectors(id) ON DELETE RESTRICT,
  species_id UUID REFERENCES plant_species(id) ON DELETE RESTRICT,
  code VARCHAR(50),
  name VARCHAR(160),
  description TEXT,
  planted_at DATE,
  latitude NUMERIC(10, 7),
  longitude NUMERIC(10, 7),
  irrigation_status VARCHAR(20) NOT NULL DEFAULT 'unknown'
    CHECK (irrigation_status IN ('yes', 'no', 'unknown')),
  status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'needs_attention', 'deceased', 'removed')),
  observations TEXT,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT plants_latitude_ck CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  CONSTRAINT plants_longitude_ck CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  CONSTRAINT plants_id_sector_uq UNIQUE (id, sector_id)
);

CREATE UNIQUE INDEX plants_code_per_sector_uq
  ON plants (sector_id, code)
  WHERE code IS NOT NULL;

CREATE INDEX plants_sector_idx ON plants (sector_id, status);
CREATE INDEX plants_species_idx ON plants (species_id);

CREATE TABLE plant_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plant_id UUID NOT NULL REFERENCES plants(id) ON DELETE RESTRICT,
  media_asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  caption TEXT,
  is_cover BOOLEAN NOT NULL DEFAULT FALSE,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  taken_at TIMESTAMPTZ,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT plant_photos_media_uq UNIQUE (plant_id, media_asset_id)
);

CREATE UNIQUE INDEX plant_one_cover_photo_uq
  ON plant_photos (plant_id)
  WHERE is_cover = TRUE;

CREATE TABLE sector_irrigation_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id UUID NOT NULL UNIQUE REFERENCES sectors(id) ON DELETE RESTRICT,
  system_type VARCHAR(30) NOT NULL DEFAULT 'unknown'
    CHECK (system_type IN ('manual', 'sprinkler', 'drip', 'other', 'none', 'unknown')),
  frequency_per_week NUMERIC(4, 1),
  schedule_description TEXT,
  notes TEXT,
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sector_irrigation_frequency_ck
    CHECK (frequency_per_week IS NULL OR frequency_per_week BETWEEN 0 AND 14)
);

CREATE TABLE care_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id UUID NOT NULL REFERENCES sectors(id) ON DELETE RESTRICT,
  plant_id UUID,
  activity_type VARCHAR(30) NOT NULL
    CHECK (activity_type IN ('planting', 'watering', 'fertilization', 'pruning', 'inspection', 'maintenance', 'photo', 'other')),
  title VARCHAR(180) NOT NULL,
  description TEXT,
  performed_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recorded_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT care_activities_plant_sector_fk
    FOREIGN KEY (plant_id, sector_id)
    REFERENCES plants (id, sector_id)
    ON DELETE RESTRICT
);

CREATE INDEX care_activities_sector_date_idx
  ON care_activities (sector_id, performed_at DESC);
CREATE INDEX care_activities_plant_date_idx
  ON care_activities (plant_id, performed_at DESC);
CREATE INDEX care_activities_author_idx
  ON care_activities (recorded_by_user_id, recorded_at DESC);

CREATE TABLE care_activity_participants (
  activity_id UUID NOT NULL REFERENCES care_activities(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  PRIMARY KEY (activity_id, user_id)
);

CREATE TABLE qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id UUID REFERENCES sectors(id) ON DELETE RESTRICT,
  plant_id UUID REFERENCES plants(id) ON DELETE RESTRICT,
  public_token VARCHAR(80) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT qr_codes_exactly_one_target_ck
    CHECK ((sector_id IS NOT NULL AND plant_id IS NULL) OR
           (sector_id IS NULL AND plant_id IS NOT NULL))
);

CREATE UNIQUE INDEX qr_codes_sector_uq ON qr_codes (sector_id) WHERE sector_id IS NOT NULL;
CREATE UNIQUE INDEX qr_codes_plant_uq ON qr_codes (plant_id) WHERE plant_id IS NOT NULL;

CREATE TABLE public_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nucleus_id UUID NOT NULL UNIQUE REFERENCES nuclei(id) ON DELETE RESTRICT,
  slug VARCHAR(120) NOT NULL UNIQUE,
  title VARCHAR(180) NOT NULL,
  introduction TEXT,
  public_email VARCHAR(254),
  cover_media_id UUID REFERENCES media_assets(id) ON DELETE SET NULL,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nucleus_id UUID REFERENCES nuclei(id) ON DELETE RESTRICT,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id UUID NOT NULL,
  action VARCHAR(30) NOT NULL CHECK (action IN ('create', 'update', 'delete', 'publish', 'unpublish')),
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX audit_events_nucleus_date_idx ON audit_events (nucleus_id, created_at DESC);
CREATE INDEX audit_events_entity_idx ON audit_events (entity_type, entity_id, created_at DESC);

COMMIT;
