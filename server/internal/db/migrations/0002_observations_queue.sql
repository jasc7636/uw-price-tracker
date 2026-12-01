-- Observations, their readings, and the job queue the OCR workers take them
-- from.
--
-- The worker connects as its own role (uw_worker, set up by the server at
-- startup) that may only execute claim_job, complete_job and fail_job. Those
-- run as their owner (SECURITY DEFINER) with a fixed search_path.

-- Functions created from here on aren't executable by everyone; only the
-- three queue functions are granted to the worker role.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE TABLE observations (
    id               text        PRIMARY KEY CHECK (char_length(id) = 26),
    alliance_id      text        NOT NULL REFERENCES alliances (id) ON DELETE CASCADE,
    kind             text        NOT NULL CHECK (kind IN ('image', 'video')),
    content_type     text        NOT NULL,
    file_name        text        NOT NULL,
    file_hash        bytea       NOT NULL CHECK (length(file_hash) = 32),
    uploaded_at      timestamptz NOT NULL,
    captured_at      timestamptz NOT NULL,
    status           text        NOT NULL DEFAULT 'queued'
                                 CHECK (status IN ('queued', 'processing', 'done', 'failed')),
    error            text,
    processing_ms    integer     CHECK (processing_ms >= 0),
    screens          text[]      NOT NULL DEFAULT '{}',
    cities           text[]      NOT NULL DEFAULT '{}',
    -- Observation-level warnings of the result document.
    warnings         text[]      NOT NULL DEFAULT '{}',
    -- Relative to the media folder: <alliance id>/<observation id>.<ext>.
    -- Nullable, with media_deleted_at, so that media retention can be added
    -- without changing what the columns mean.
    media_path       text,
    media_size       bigint      CHECK (media_size >= 0),
    media_deleted_at timestamptz
);

CREATE INDEX observations_alliance_captured ON observations (alliance_id, captured_at);

-- One reading per market card or priced Products Info good. Each extracted
-- field (city, item, price, price_pct, stock) has its current value as a
-- queryable column plus the OCR's raw text, confidence and engine. A field
-- with all four null wasn't read.
CREATE TABLE readings (
    observation_id   text        NOT NULL REFERENCES observations (id) ON DELETE CASCADE,
    id               text        NOT NULL,
    -- Order within the observation.
    position         integer     NOT NULL,
    screen           text        CHECK (screen IN ('purchase', 'sell', 'products_info', 'unknown')),
    partial          boolean     NOT NULL DEFAULT false,
    -- The location: null bbox means none (added readings); null frame_ms an image.
    frame_ms         integer,
    bbox             integer[]   CHECK (cardinality(bbox) = 4),
    warnings         text[]      NOT NULL DEFAULT '{}',
    rejected         boolean     NOT NULL,
    reason           text        CHECK (reason IN ('city_unmatched', 'item_unmatched', 'no_price', 'implausible')),
    edited_by        text        CHECK (edited_by IN ('uploader', 'admin')),
    edited_at        timestamptz,

    city             text,
    city_raw         text,
    city_confidence  real,
    city_engine      text,
    item             text,
    item_raw         text,
    item_confidence  real,
    item_engine      text,
    price            integer,
    price_raw        text,
    price_confidence real,
    price_engine     text,
    price_pct            integer,
    price_pct_raw        text,
    price_pct_confidence real,
    price_pct_engine     text,
    stock            integer,
    stock_raw        text,
    stock_confidence real,
    stock_engine     text,

    PRIMARY KEY (observation_id, id),
    CHECK (rejected = (reason IS NOT NULL))
);

CREATE INDEX readings_city_item ON readings (city, item);

-- One job per observation waiting for or in processing.
CREATE TABLE jobs (
    id               bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    observation_id   text        NOT NULL UNIQUE REFERENCES observations (id) ON DELETE CASCADE,
    alliance_id      text        NOT NULL REFERENCES alliances (id) ON DELETE CASCADE,
    attempts         integer     NOT NULL DEFAULT 0,
    lease_expires_at timestamptz,
    worker_id        text,
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX jobs_created ON jobs (created_at, id);

-- JSON Schemas the database validates against, keyed by name. The server
-- writes the shared result-document schema here at every start, from its
-- copy of api/result-document.schema.json.
CREATE TABLE json_schemas (
    name   text  PRIMARY KEY,
    schema jsonb NOT NULL
);

-- jsonschema_errors returns the ways instance violates schema, one message
-- each, prefixed with the JSON Pointer of the offending value. root is the
-- document $ref resolves against.
--
-- It implements the subset of JSON Schema 2020-12 the shared schemas use and
-- raises an exception on any other keyword, so that a schema using one fails
-- loudly instead of passing everything.
CREATE FUNCTION jsonschema_errors(schema jsonb, instance jsonb, root jsonb, path text)
RETURNS SETOF text
LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    keyword   text;
    value     jsonb;
    itype     text := jsonb_typeof(instance);
    types     jsonb;
    matches   integer;
    sub       jsonb;
    key       text;
    elem      jsonb;
    idx       bigint;
BEGIN
    IF jsonb_typeof(schema) = 'boolean' THEN
        IF schema = 'false'::jsonb THEN
            RETURN NEXT path || ': not allowed';
        END IF;
        RETURN;
    END IF;

    FOR keyword, value IN SELECT * FROM jsonb_each(schema) LOOP
        CASE keyword
        WHEN '$schema', '$id', 'title', 'description', '$defs', 'examples', '$comment' THEN
            NULL;  -- annotations
        WHEN 'then', 'else' THEN
            NULL;  -- applied with 'if'
        WHEN '$ref' THEN
            IF left(value #>> '{}', 2) <> '#/' THEN
                RAISE EXCEPTION 'jsonschema: only local $ref is supported, got %', value;
            END IF;
            sub := root #> string_to_array(substr(value #>> '{}', 3), '/');
            IF sub IS NULL THEN
                RAISE EXCEPTION 'jsonschema: $ref % not found', value;
            END IF;
            RETURN QUERY SELECT * FROM jsonschema_errors(sub, instance, root, path);
        WHEN 'type' THEN
            types := CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE jsonb_build_array(value) END;
            IF NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(types) t
                WHERE t = itype
                   OR (t = 'integer' AND CASE WHEN itype = 'number'
                       THEN (instance #>> '{}')::numeric = trunc((instance #>> '{}')::numeric) ELSE false END)
            ) THEN
                RETURN NEXT format('%s: must be of type %s, is %s', path, types, itype);
            END IF;
        WHEN 'enum' THEN
            IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(value) e WHERE e = instance) THEN
                RETURN NEXT format('%s: must be one of %s', path, value);
            END IF;
        WHEN 'const' THEN
            IF instance <> value THEN
                RETURN NEXT format('%s: must be %s', path, value);
            END IF;
        WHEN 'minimum' THEN
            IF itype = 'number' THEN
                IF (instance #>> '{}')::numeric < (value #>> '{}')::numeric THEN
                    RETURN NEXT format('%s: must be at least %s', path, value);
                END IF;
            END IF;
        WHEN 'maximum' THEN
            IF itype = 'number' THEN
                IF (instance #>> '{}')::numeric > (value #>> '{}')::numeric THEN
                    RETURN NEXT format('%s: must be at most %s', path, value);
                END IF;
            END IF;
        WHEN 'minLength' THEN
            IF itype = 'string' THEN
                IF char_length(instance #>> '{}') < (value #>> '{}')::integer THEN
                    RETURN NEXT format('%s: must be at least %s characters long', path, value);
                END IF;
            END IF;
        WHEN 'minItems' THEN
            IF itype = 'array' THEN
                IF jsonb_array_length(instance) < (value #>> '{}')::integer THEN
                    RETURN NEXT format('%s: must have at least %s items', path, value);
                END IF;
            END IF;
        WHEN 'maxItems' THEN
            IF itype = 'array' THEN
                IF jsonb_array_length(instance) > (value #>> '{}')::integer THEN
                    RETURN NEXT format('%s: must have at most %s items', path, value);
                END IF;
            END IF;
        WHEN 'uniqueItems' THEN
            IF itype = 'array' AND value = 'true'::jsonb THEN
                IF (SELECT count(DISTINCT e) FROM jsonb_array_elements(instance) e) <> jsonb_array_length(instance) THEN
                    RETURN NEXT format('%s: items must be unique', path);
                END IF;
            END IF;
        WHEN 'items' THEN
            IF itype = 'array' THEN
                FOR elem, idx IN SELECT e, i - 1 FROM jsonb_array_elements(instance) WITH ORDINALITY AS a(e, i) LOOP
                    RETURN QUERY SELECT * FROM jsonschema_errors(value, elem, root, path || '/' || idx);
                END LOOP;
            END IF;
        WHEN 'required' THEN
            IF itype = 'object' THEN
                FOR key IN SELECT jsonb_array_elements_text(value) LOOP
                    IF NOT instance ? key THEN
                        RETURN NEXT format('%s: %s is required', path, key);
                    END IF;
                END LOOP;
            END IF;
        WHEN 'properties' THEN
            IF itype = 'object' THEN
                FOR key, sub IN SELECT * FROM jsonb_each(value) LOOP
                    IF instance ? key THEN
                        RETURN QUERY SELECT * FROM jsonschema_errors(sub, instance -> key, root, path || '/' || key);
                    END IF;
                END LOOP;
            END IF;
        WHEN 'additionalProperties' THEN
            IF itype = 'object' THEN
                FOR key IN SELECT k FROM jsonb_object_keys(instance) k
                           WHERE NOT coalesce(schema -> 'properties', '{}'::jsonb) ? k LOOP
                    RETURN QUERY SELECT * FROM jsonschema_errors(value, instance -> key, root, path || '/' || key);
                END LOOP;
            END IF;
        WHEN 'oneOf' THEN
            matches := 0;
            FOR sub IN SELECT jsonb_array_elements(value) LOOP
                IF NOT EXISTS (SELECT 1 FROM jsonschema_errors(sub, instance, root, path)) THEN
                    matches := matches + 1;
                END IF;
            END LOOP;
            IF matches <> 1 THEN
                RETURN NEXT format('%s: must match exactly one of the oneOf schemas, matches %s', path, matches);
            END IF;
        WHEN 'if' THEN
            IF NOT EXISTS (SELECT 1 FROM jsonschema_errors(value, instance, root, path)) THEN
                IF schema ? 'then' THEN
                    RETURN QUERY SELECT * FROM jsonschema_errors(schema -> 'then', instance, root, path);
                END IF;
            ELSIF schema ? 'else' THEN
                RETURN QUERY SELECT * FROM jsonschema_errors(schema -> 'else', instance, root, path);
            END IF;
        ELSE
            RAISE EXCEPTION 'jsonschema: keyword % is not supported', keyword;
        END CASE;
    END LOOP;
END;
$$;

-- claim_job takes the oldest waiting job, or one whose lease has expired, for
-- worker_id: it sets the lease, counts the attempt and marks the observation
-- processing. No row when no job is waiting. media_path is relative to the
-- media folder.
CREATE FUNCTION claim_job(worker_id text, lease interval)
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

    SELECT * INTO job FROM jobs j
    WHERE j.lease_expires_at IS NULL OR j.lease_expires_at < now()
    ORDER BY j.created_at, j.id
    LIMIT 1
    FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE jobs SET attempts = jobs.attempts + 1,
                    lease_expires_at = now() + lease,
                    worker_id = claim_job.worker_id
    WHERE jobs.id = job.id;
    UPDATE observations SET status = 'processing' WHERE observations.id = job.observation_id;

    RETURN QUERY
    SELECT job.id, job.attempts + 1, o.id, o.kind, o.content_type, o.media_path
    FROM observations o WHERE o.id = job.observation_id;
END;
$$;

-- complete_job stores the result document of a claimed job: it validates it
-- against the shared schema, inserts its readings, marks the observation done
-- and deletes the job, in one transaction. It returns false and changes
-- nothing when the job no longer exists or was claimed again since (attempt
-- differs). A document that doesn't match the schema raises an exception
-- (SQLSTATE 22023) listing the problems.
CREATE FUNCTION complete_job(job_id bigint, attempt integer, result jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    job      jobs%ROWTYPE;
    schema   jsonb;
    problems text[];
BEGIN
    SELECT s.schema INTO schema FROM json_schemas s WHERE s.name = 'result-document';
    IF schema IS NULL THEN
        RAISE EXCEPTION 'complete_job: the result-document schema is missing';
    END IF;
    problems := ARRAY(SELECT e FROM jsonschema_errors(schema, result, schema, '') e LIMIT 20);
    IF cardinality(problems) > 0 THEN
        RAISE EXCEPTION 'complete_job: the result document doesn''t match the schema: %',
            array_to_string(problems, '; ')
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO job FROM jobs j
    WHERE j.id = complete_job.job_id AND j.attempts = complete_job.attempt
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    INSERT INTO readings (
        observation_id, id, position, screen, partial, frame_ms, bbox, warnings, rejected, reason,
        city, city_raw, city_confidence, city_engine,
        item, item_raw, item_confidence, item_engine,
        price, price_raw, price_confidence, price_engine,
        price_pct, price_pct_raw, price_pct_confidence, price_pct_engine,
        stock, stock_raw, stock_confidence, stock_engine)
    SELECT job.observation_id,
           'r_' || CASE WHEN n < 10 THEN '0' ELSE '' END || n,
           n,
           r ->> 'screen',
           (r ->> 'partial')::boolean,
           (r #>> '{location,frame_ms}')::integer,
           ARRAY(SELECT jsonb_array_elements_text(r #> '{location,bbox}')::integer),
           ARRAY(SELECT jsonb_array_elements_text(r -> 'warnings')),
           (r ->> 'rejected')::boolean,
           r ->> 'reason',
           r #>> '{city,value}', r #>> '{city,raw}', (r #>> '{city,confidence}')::real, r #>> '{city,engine}',
           r #>> '{item,value}', r #>> '{item,raw}', (r #>> '{item,confidence}')::real, r #>> '{item,engine}',
           (r #>> '{price,value}')::integer, r #>> '{price,raw}',
           (r #>> '{price,confidence}')::real, r #>> '{price,engine}',
           (r #>> '{price_pct,value}')::integer, r #>> '{price_pct,raw}',
           (r #>> '{price_pct,confidence}')::real, r #>> '{price_pct,engine}',
           (r #>> '{stock,value}')::integer, r #>> '{stock,raw}',
           (r #>> '{stock,confidence}')::real, r #>> '{stock,engine}'
    FROM jsonb_array_elements(result -> 'readings') WITH ORDINALITY AS x(r, n);

    UPDATE observations SET
        status = 'done',
        error = NULL,
        processing_ms = (result ->> 'processing_ms')::integer,
        screens = ARRAY(SELECT jsonb_array_elements_text(result -> 'screens')),
        cities = ARRAY(SELECT jsonb_array_elements_text(result -> 'cities')),
        warnings = ARRAY(SELECT jsonb_array_elements_text(result -> 'warnings'))
    WHERE id = job.observation_id;

    DELETE FROM jobs WHERE id = job.id;
    RETURN true;
END;
$$;

-- fail_job ends a claimed job whose media couldn't be processed: the
-- observation becomes failed with the error message and the job is deleted.
-- It returns false and changes nothing when the job no longer exists or was
-- claimed again since (attempt differs).
CREATE FUNCTION fail_job(job_id bigint, attempt integer, error text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    job jobs%ROWTYPE;
BEGIN
    SELECT * INTO job FROM jobs j
    WHERE j.id = fail_job.job_id AND j.attempts = fail_job.attempt
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    UPDATE observations SET
        status = 'failed',
        error = left(coalesce(nullif(btrim(fail_job.error), ''), 'processing failed'), 2000)
    WHERE id = job.observation_id;
    DELETE FROM jobs WHERE id = job.id;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION jsonschema_errors(jsonb, jsonb, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION claim_job(text, interval) FROM PUBLIC;
REVOKE ALL ON FUNCTION complete_job(bigint, integer, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION fail_job(bigint, integer, text) FROM PUBLIC;
