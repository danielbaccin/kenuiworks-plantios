-- F27: distinguish setup nuclei from operationally active nuclei.
BEGIN;
ALTER TABLE nuclei
  ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'active'
  CHECK (status IN ('setup', 'active', 'inactive'));
CREATE INDEX nuclei_status_idx ON nuclei (status, is_active);
COMMIT;
