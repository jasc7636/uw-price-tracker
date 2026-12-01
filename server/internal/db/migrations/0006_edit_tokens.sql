-- Edit tokens: one per upload request, covering every observation the
-- request created. Stored only as SHA-256 hashes. A token works while at
-- least one of its observations exists.
CREATE TABLE edit_tokens (
    id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    alliance_id text        NOT NULL REFERENCES alliances (id) ON DELETE CASCADE,
    token_hash  bytea       NOT NULL UNIQUE CHECK (length(token_hash) = 32),
    created_at  timestamptz NOT NULL
);

ALTER TABLE observations
    ADD COLUMN edit_token_id bigint REFERENCES edit_tokens (id) ON DELETE SET NULL,
    -- How many readings were added by hand: added readings are numbered
    -- a_01, a_02, … and a deleted one's id is never given out again.
    ADD COLUMN added_readings integer NOT NULL DEFAULT 0 CHECK (added_readings >= 0);

CREATE INDEX observations_edit_token ON observations (edit_token_id);
