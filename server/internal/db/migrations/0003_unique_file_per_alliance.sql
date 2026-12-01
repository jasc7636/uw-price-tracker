-- Each file is stored once per alliance. An upload of the same content (by
-- SHA-256) returns the existing observation instead of creating one.
ALTER TABLE observations
    ADD CONSTRAINT observations_alliance_file_hash UNIQUE (alliance_id, file_hash);
