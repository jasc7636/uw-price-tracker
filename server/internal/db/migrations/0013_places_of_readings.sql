-- A reading has a list of places: the frames of the recording (or the
-- screenshot) and the boxes in them where its good can be seen.

-- In the order of the recording, as in the result document: frame_ms (null for
-- a screenshot), bbox, and matches, which says whether the reading's values
-- were read there. Empty for readings added by hand. An edit doesn't change it.
--
-- frame_ms and bbox stay for earlier versions of the server, which read only
-- them: going back to one doesn't undo migrations. They have the first place
-- that matches.
ALTER TABLE readings ADD COLUMN locations jsonb NOT NULL DEFAULT '[]';

UPDATE readings
SET locations = jsonb_build_array(jsonb_build_object('frame_ms', frame_ms, 'bbox', bbox, 'matches', true))
WHERE bbox IS NOT NULL;

-- As before, and it also supports the keyword contains.
CREATE OR REPLACE FUNCTION jsonschema_errors(schema jsonb, instance jsonb, root jsonb, path text)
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
        WHEN 'contains' THEN
            IF itype = 'array' THEN
                IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(instance) AS a(e)
                               WHERE NOT EXISTS (SELECT 1 FROM jsonschema_errors(value, e, root, path))) THEN
                    RETURN NEXT format('%s: must have an item that matches %s', path, value);
                END IF;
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

-- complete_job stores the result document of a claimed job: it validates it
-- against the shared schema, inserts its readings, marks the observation done
-- and deletes the job, in one transaction. It returns false and changes
-- nothing when the job no longer exists or was claimed again since (attempt
-- differs). A document that doesn't match the schema raises an exception
-- (SQLSTATE 22023) listing the problems.
--
-- A reading may have one location instead of its locations, as the workers of
-- earlier versions write it. That becomes a list with one place, which
-- matches. The stored schema decides which form is accepted: after going back,
-- it is the one of the earlier version.
CREATE OR REPLACE FUNCTION complete_job(job_id bigint, attempt integer, result jsonb)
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
        observation_id, id, position, screen, partial, locations, frame_ms, bbox, warnings, rejected, reason,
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
           places,
           (first_match ->> 'frame_ms')::integer,
           ARRAY(SELECT jsonb_array_elements_text(first_match -> 'bbox')::integer),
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
    FROM jsonb_array_elements(result -> 'readings') WITH ORDINALITY AS x(r, n)
    CROSS JOIN LATERAL (
        SELECT coalesce(r -> 'locations', jsonb_build_array((r -> 'location') || '{"matches": true}'))
    ) AS p(places)
    LEFT JOIN LATERAL (
        SELECT place FROM jsonb_array_elements(places) WITH ORDINALITY AS l(place, i)
        WHERE (place ->> 'matches')::boolean
        ORDER BY i LIMIT 1
    ) AS m(first_match) ON true;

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
