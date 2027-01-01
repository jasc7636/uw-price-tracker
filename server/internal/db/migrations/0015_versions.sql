-- The version of an observation. Who changes or deletes one has to know its
-- newest version, so that nobody overwrites or deletes what they haven't seen.
-- The server raises it with every edit.
ALTER TABLE observations ADD COLUMN version integer NOT NULL DEFAULT 1;

-- It also goes up when the observation is finished: whoever saw it waiting
-- doesn't know its readings. Several of the queue functions finish one. Being
-- claimed makes no difference, so that a waiting upload can still be cancelled
-- while it is read.
CREATE FUNCTION raise_version() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    NEW.version := OLD.version + 1;
    RETURN NEW;
END;
$$;

CREATE TRIGGER observation_finished
    BEFORE UPDATE OF status ON observations
    FOR EACH ROW
    WHEN (NEW.status IN ('done', 'failed') AND OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION raise_version();
