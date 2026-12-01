-- A fair, robust queue: alliances take turns, a worker can extend its lease,
-- and a job gets at most 3 attempts.

-- For counting an alliance's jobs against its queue cap.
CREATE INDEX jobs_alliance ON jobs (alliance_id);

-- When each alliance last had a turn: claim_job takes the next job of the
-- waiting alliance whose turn lies furthest back. turn comes from a sequence,
-- so that turns are strictly ordered.
CREATE SEQUENCE queue_turn_seq;
CREATE TABLE queue_turns (
    alliance_id text   PRIMARY KEY REFERENCES alliances (id) ON DELETE CASCADE,
    turn        bigint NOT NULL
);

-- claim_job takes the next job for worker_id: it sets the lease, counts the
-- attempt and marks the observation processing. No row when no job is
-- waiting. media_path is relative to the media folder.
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

-- expire_jobs ends the jobs whose third attempt's lease has expired: the
-- worker died on them three times. Their observations fail with an error
-- message and the jobs are deleted. Jobs another transaction holds are left
-- for the next call.
CREATE FUNCTION expire_jobs()
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    WITH expired AS (
        DELETE FROM jobs WHERE id IN (
            SELECT j.id FROM jobs j
            WHERE j.attempts >= 3 AND j.lease_expires_at < now()
            FOR UPDATE SKIP LOCKED)
        RETURNING jobs.observation_id
    )
    UPDATE observations o SET
        status = 'failed',
        error = 'Processing was given up after 3 attempts that didn''t finish.'
    FROM expired e WHERE o.id = e.observation_id;
END;
$$;

-- extend_job renews the lease of a claimed job: it then expires lease from
-- now. It returns false and changes nothing when the job no longer exists or
-- was claimed again since (attempt differs).
CREATE FUNCTION extend_job(job_id bigint, attempt integer, lease interval)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF lease IS NULL OR lease <= interval '0' THEN
        RAISE EXCEPTION 'extend_job: lease must be positive' USING ERRCODE = '22023';
    END IF;
    UPDATE jobs SET lease_expires_at = now() + lease
    WHERE jobs.id = extend_job.job_id AND jobs.attempts = extend_job.attempt;
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION expire_jobs() FROM PUBLIC;
REVOKE ALL ON FUNCTION extend_job(bigint, integer, interval) FROM PUBLIC;
