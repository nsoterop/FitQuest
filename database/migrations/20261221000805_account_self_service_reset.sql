-- Product data reset. Auth, ledger and request accounting are independent.
SET LOCAL lock_timeout = '5s';
CREATE TABLE fitquest.account_data_reset (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  data_version uuid NOT NULL,
  operation_id uuid NOT NULL
);
ALTER TABLE fitquest.account_data_reset ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitquest.account_data_reset FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fitquest.account_data_reset FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON fitquest.account_data_reset TO fitquest_app;
CREATE POLICY owner_only ON fitquest.account_data_reset FOR SELECT TO fitquest_app
  USING (user_id = nullif(current_setting('fitquest.user_id', true), '')::uuid);

CREATE TABLE fitquest.account_reset_cancellations (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  PRIMARY KEY (user_id, operation_id)
);
ALTER TABLE fitquest.account_reset_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitquest.account_reset_cancellations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fitquest.account_reset_cancellations FROM PUBLIC, anon, authenticated, service_role, fitquest_app;

CREATE FUNCTION fitquest.reset_account_data(session uuid, expected_version uuid, operation uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner_id uuid := nullif(pg_catalog.current_setting('fitquest.user_id', true), '')::uuid;
  previous fitquest.account_data_reset%ROWTYPE;
BEGIN
  IF owner_id IS NULL OR session IS NULL OR operation IS NULL OR NOT fitquest.session_active(session, owner_id) THEN
    RETURN 'session_ended';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 0));
  SELECT * INTO previous FROM fitquest.account_data_reset WHERE user_id = owner_id;
  IF previous.operation_id = operation THEN RETURN 'reset_completed'; END IF;
  IF previous.data_version IS DISTINCT FROM expected_version THEN RETURN 'account_data_changed'; END IF;
  IF EXISTS (SELECT 1 FROM fitquest.account_reset_cancellations WHERE user_id = owner_id AND operation_id = operation) THEN
    RETURN 'account_reset_cancelled';
  END IF;
  -- This exceeds provider dispatch deadlines. Older unresolved reservations remain charged,
  -- and the new data version prevents late content from being written into the fresh account.
  IF EXISTS (SELECT 1 FROM fitquest.onboarding_attempts
     WHERE user_id = owner_id AND state = 'reserved' AND created_at > now() - interval '10 minutes') THEN
    RETURN 'account_reset_busy';
  END IF;

  DELETE FROM fitquest.weekly_schedules WHERE user_id = owner_id;
  DELETE FROM fitquest.training_plans WHERE user_id = owner_id;
  DELETE FROM fitquest.training_summaries WHERE user_id = owner_id;
  DELETE FROM fitquest.onboarding_conversations WHERE user_id = owner_id;
  DELETE FROM fitquest.coaching_drafts WHERE user_id = owner_id;
  DELETE FROM fitquest.workout_journal_operations WHERE user_id = owner_id;
  DELETE FROM fitquest.workout_journals WHERE user_id = owner_id;
  DELETE FROM fitquest.food_library_operations WHERE user_id = owner_id;
  DELETE FROM fitquest.food_operations WHERE user_id = owner_id;
  DELETE FROM fitquest.food_library WHERE user_id = owner_id;
  DELETE FROM fitquest.food_entries WHERE user_id = owner_id;
  DELETE FROM fitquest.food_days WHERE user_id = owner_id;
  DELETE FROM fitquest.body_weight_operations WHERE user_id = owner_id;
  DELETE FROM fitquest.body_weights WHERE user_id = owner_id;
  DELETE FROM fitquest.account_preferences WHERE user_id = owner_id;
  DELETE FROM fitquest.profiles WHERE user_id = owner_id;

  DELETE FROM fitquest.account_reset_cancellations WHERE user_id = owner_id;
  INSERT INTO fitquest.account_data_reset(user_id, data_version, operation_id)
    VALUES (owner_id, pg_catalog.gen_random_uuid(), operation)
    ON CONFLICT (user_id) DO UPDATE SET data_version = excluded.data_version, operation_id = excluded.operation_id;
  RETURN 'reset_completed';
END;
$$;
REVOKE ALL ON FUNCTION fitquest.reset_account_data(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION fitquest.reset_account_data(uuid,uuid,uuid) TO fitquest_app;

-- A request that has not arrived yet must be fenced before the device resumes showing data.
CREATE FUNCTION fitquest.cancel_account_reset(session uuid, expected_version uuid, operation uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner_id uuid := nullif(pg_catalog.current_setting('fitquest.user_id', true), '')::uuid;
  current_version uuid;
BEGIN
  IF owner_id IS NULL OR session IS NULL OR operation IS NULL OR NOT fitquest.session_active(session, owner_id) THEN
    RETURN 'session_ended';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 0));
  SELECT data_version INTO current_version FROM fitquest.account_data_reset WHERE user_id = owner_id;
  IF current_version IS NOT DISTINCT FROM expected_version THEN
    INSERT INTO fitquest.account_reset_cancellations(user_id, operation_id) VALUES (owner_id, operation)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN 'reset_status';
END;
$$;
REVOKE ALL ON FUNCTION fitquest.cancel_account_reset(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION fitquest.cancel_account_reset(uuid,uuid,uuid) TO fitquest_app;
