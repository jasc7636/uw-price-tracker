-- A job stores the trace of the upload that queued it, so that the worker
-- continues that trace.

-- The W3C trace context (a traceparent value) of the request that queued the
-- job. Null when the server recorded no trace.
ALTER TABLE jobs ADD COLUMN trace_context text;

-- The columns a function returns can't be changed, so it is created anew. The
-- worker role may execute it again once the server has set up the role, which
-- it does in the same transaction. A worker of an earlier version keeps
-- working: it names the columns it reads.
DROP FUNCTION claim_job(text, interval);

-- claim_job takes the next job for worker_id: it sets the lease, counts the
-- attempt and marks the observation processing. No row when no job is
-- waiting. media_path is relative to the media folder. trace_context and
-- queued_at are those of the upload, on every attempt. Either way it records
-- that the worker was seen.
--
-- Alliances take turns: the next job belongs to the waiting alliance that
-- had its last turn longest ago; of alliances that never had one, the one
-- whose oldest waiting job is the oldest goes first. An alliance's jobs are
-- taken in upload order. A job whose lease has expired is waiting again,
-- unless that was its third attempt: then its observation fails and the job
-- is deleted.
CREATE FUNCTION claim_job(worker_id text, lease interval)
RETURNS TABLE (job_id bigint, attempt integer, observation_id text, kind text,
               content_type text, media_path text, trace_context text, queued_at timestamptz)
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
    SELECT job.id, job.attempts + 1, o.id, o.kind, o.content_type, o.media_path,
           job.trace_context, job.created_at
    FROM observations o WHERE o.id = job.observation_id;
END;
$$;

REVOKE ALL ON FUNCTION claim_job(text, interval) FROM PUBLIC;
