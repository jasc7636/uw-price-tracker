-- Uploads that are being sent in chunks and aren't completed yet. The chunks
-- are in the media folder. A row is deleted once its file became an
-- observation, was refused or turned out to be a duplicate.
CREATE TABLE chunked_uploads (
    id          text        PRIMARY KEY CHECK (char_length(id) = 26),
    alliance_id text        NOT NULL REFERENCES alliances (id) ON DELETE CASCADE,
    file_name   text        NOT NULL,
    size        bigint      NOT NULL CHECK (size > 0),
    -- Kept for each upload: the setting may change before it is completed.
    chunk_size  bigint      NOT NULL CHECK (chunk_size > 0),
    started_at  timestamptz NOT NULL,
    -- The numbers of the chunks that arrived whole, from 1, in no order.
    received    integer[]   NOT NULL DEFAULT '{}'
);

CREATE INDEX chunked_uploads_alliance ON chunked_uploads (alliance_id);
