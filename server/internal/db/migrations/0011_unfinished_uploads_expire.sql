-- When an unfinished upload was last active: when its last whole chunk arrived,
-- or when it was started, before the first one. It expires some time after
-- that. The row of an expired upload stays until the next media cleanup, but
-- counts as gone.
ALTER TABLE chunked_uploads ADD COLUMN active_at timestamptz;
UPDATE chunked_uploads SET active_at = started_at;
ALTER TABLE chunked_uploads ALTER COLUMN active_at SET NOT NULL;
