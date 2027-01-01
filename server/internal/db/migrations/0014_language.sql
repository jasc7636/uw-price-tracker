-- The language that the game was read in, as the code that the rules file has
-- for it. Null when no known screen was seen, and while the observation isn't
-- done. An edit doesn't change it.
ALTER TABLE observations ADD COLUMN language text;

-- Until now, only English was read.
UPDATE observations SET language = 'en'
WHERE status = 'done' AND screens && ARRAY['purchase', 'sell', 'products_info'];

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
-- it is the one of the earlier version. The same goes for a document without a
-- language: the observation then has none.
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
        language = result ->> 'language',
        screens = ARRAY(SELECT jsonb_array_elements_text(result -> 'screens')),
        cities = ARRAY(SELECT jsonb_array_elements_text(result -> 'cities')),
        warnings = ARRAY(SELECT jsonb_array_elements_text(result -> 'warnings'))
    WHERE id = job.observation_id;

    DELETE FROM jobs WHERE id = job.id;
    RETURN true;
END;
$$;
