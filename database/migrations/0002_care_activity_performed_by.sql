-- Migration: 0002_care_activity_performed_by
-- Adds the name/description of the person(s) who performed the activity.
-- The authenticated user who records the activity remains recorded_by_user_id.

BEGIN;

ALTER TABLE care_activities
  ADD COLUMN performed_by VARCHAR(240);

COMMIT;
