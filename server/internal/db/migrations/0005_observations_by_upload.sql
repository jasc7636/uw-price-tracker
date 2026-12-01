-- GET /observations lists an alliance's observations newest upload first and
-- pages through them by (uploaded_at, id).
CREATE INDEX observations_alliance_uploaded ON observations (alliance_id, uploaded_at DESC, id DESC);
