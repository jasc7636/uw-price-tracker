-- Alliances and their capability tokens.
--
-- The admin token is stored only as its SHA-256 hash. The member token is
-- stored as its SHA-256 hash, to look it up, and encrypted (AES-256-GCM with
-- MEMBER_TOKEN_KEY), so that the member link can be shown again.
CREATE TABLE alliances (
    id                text        PRIMARY KEY CHECK (char_length(id) = 26),
    name              text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
    created_at        timestamptz NOT NULL,
    member_token_hash bytea       NOT NULL UNIQUE CHECK (length(member_token_hash) = 32),
    member_token_enc  bytea       NOT NULL,
    admin_token_hash  bytea       NOT NULL UNIQUE CHECK (length(admin_token_hash) = 32)
);
