-- The observation that a completed upload became. The row stays until it
-- expires, so that completing can be repeated when its answer got lost. It
-- isn't unfinished any more: it doesn't count towards the limits, takes no
-- chunks, and its chunks are deleted. Null while the upload is unfinished. An
-- upload whose file is refused or a duplicate is still deleted at once.
ALTER TABLE chunked_uploads ADD COLUMN observation_id text REFERENCES observations (id) ON DELETE CASCADE;
