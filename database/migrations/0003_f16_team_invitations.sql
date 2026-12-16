-- F16: convites de acesso à equipe por link de uso único.
BEGIN;

CREATE TABLE team_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nucleus_id UUID NOT NULL REFERENCES nuclei(id) ON DELETE RESTRICT,
  email VARCHAR(254) NOT NULL,
  role VARCHAR(30) NOT NULL CHECK (role IN ('monitor', 'collaborator')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX team_invitations_nucleus_idx
  ON team_invitations (nucleus_id, created_at DESC);
CREATE INDEX team_invitations_pending_email_idx
  ON team_invitations (LOWER(email), expires_at)
  WHERE accepted_at IS NULL;

COMMIT;
