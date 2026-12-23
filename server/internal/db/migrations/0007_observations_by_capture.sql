-- GET /observations lists an alliance's observations newest capture first and
-- pages through them by (captured_at, id), no longer by upload.
DROP INDEX observations_alliance_uploaded;
CREATE INDEX observations_alliance_captured_id ON observations (alliance_id, captured_at DESC, id DESC);
