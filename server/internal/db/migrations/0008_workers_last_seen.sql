-- When each worker was last seen, for the health check (GET /healthz).

-- worker_id is the ID a worker claims jobs with. A restarted worker may have a
-- new one; worker_seen removes the old one after a day.
CREATE TABLE workers (
    worker_id    text        PRIMARY KEY,
    last_seen_at timestamptz NOT NULL
);

-- worker_seen records that the worker with this ID is alive, and removes the
-- workers not seen for a day. It leaves out rows that another call holds: two
-- workers that come back after a day would otherwise wait for each other.
CREATE FUNCTION worker_seen(id text)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF id IS NULL THEN
        RETURN;
    END IF;
    INSERT INTO workers (worker_id, last_seen_at) VALUES (id, now())
    ON CONFLICT (worker_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;
    DELETE FROM workers WHERE worker_id IN (
        SELECT w.worker_id FROM workers w
        WHERE w.last_seen_at < now() - interval '1 day'
        FOR UPDATE SKIP LOCKED);
END;
$$;

REVOKE ALL ON FUNCTION worker_seen(text) FROM PUBLIC;

-- claim_job takes the next job for worker_id: it sets the lease, counts the
-- attempt and marks the observation processing. No row when no job is
-- waiting. media_path is relative to the media folder. Either way it records
-- that the worker was seen.
--
-- Alliances take turns: the next job belongs to the waiting alliance that
-- had its last turn longest ago; of alliances that never had one, the one
-- whose oldest waiting job is the oldest goes first. An alliance's jobs are
-- taken in upload order. A job whose lease has expired is waiting again,
-- unless that was its third attempt: then its observation fails and the job
-- is deleted.
CREATE OR REPLACE FUNCTION claim_job(worker_id text, lease interval)
RETURNS TABLE (job_id bigint, attempt integer, observation_id text, kind text,
               content_type text, media_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    job jobs%ROWTYPE;
BEGIN
    IF lease IS NULL OR lease <= interval '0' THEN
        RAISE EXCEPTION 'claim_job: lease must be positive' USING ERRCODE = '22023';
    END IF;

    PERFORM worker_seen(claim_job.worker_id);
    PERFORM expire_jobs();

    SELECT j.* INTO job FROM jobs j
    LEFT JOIN queue_turns t ON t.alliance_id = j.alliance_id
    WHERE j.lease_expires_at IS NULL OR j.lease_expires_at < now()
    ORDER BY t.turn NULLS FIRST, j.created_at, j.id
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE jobs SET attempts = jobs.attempts + 1,
                    lease_expires_at = now() + lease,
                    worker_id = claim_job.worker_id
    WHERE jobs.id = job.id;
    UPDATE observations SET status = 'processing' WHERE observations.id = job.observation_id;
    INSERT INTO queue_turns (alliance_id, turn) VALUES (job.alliance_id, nextval('queue_turn_seq'))
    ON CONFLICT (alliance_id) DO UPDATE SET turn = EXCLUDED.turn;

    RETURN QUERY
    SELECT job.id, job.attempts + 1, o.id, o.kind, o.content_type, o.media_path
    FROM observations o WHERE o.id = job.observation_id;
END;
$$;

-- extend_job renews the lease of a claimed job: it then expires lease from
-- now. It also records that the job's worker was seen. It returns false and
-- changes nothing when the job no longer exists or was claimed again since
-- (attempt differs).
CREATE OR REPLACE FUNCTION extend_job(job_id bigint, attempt integer, lease interval)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    job_worker_id text;
BEGIN
    IF lease IS NULL OR lease <= interval '0' THEN
        RAISE EXCEPTION 'extend_job: lease must be positive' USING ERRCODE = '22023';
    END IF;
    UPDATE jobs SET lease_expires_at = now() + lease
    WHERE jobs.id = extend_job.job_id AND jobs.attempts = extend_job.attempt
    RETURNING jobs.worker_id INTO job_worker_id;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    PERFORM worker_seen(job_worker_id);
    RETURN true;
END;
$$;
