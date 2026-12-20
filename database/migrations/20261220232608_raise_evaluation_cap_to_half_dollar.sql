-- Owner-approved cumulative evaluation cap. Retain all settled and outstanding liabilities.
DO $$
DECLARE
  old_constraint text;
  reservation_definition text;
  changed integer;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  -- This is the same transaction lock used by the permanent ledger's reserve and settle paths.
  PERFORM pg_catalog.pg_advisory_xact_lock(71629101);

  SELECT pg_get_constraintdef(oid)
  INTO old_constraint
  FROM pg_constraint
  WHERE conrelid = 'fitquest.ai_budget'::regclass
    AND conname = 'ai_budget_evaluation_cap_micro_check'
    AND contype = 'c'
    AND convalidated;

  reservation_definition := pg_get_functiondef('fitquest.reserve_onboarding(uuid,bigint,bigint)'::regprocedure);
  -- Both the hosted lifetime policy and the separate local-only monthly policy use this sublimit.
  IF old_constraint IS NULL
     OR position('evaluation_cap_micro >= 1' in old_constraint) = 0
     OR position('evaluation_cap_micro <= 250000' in old_constraint) = 0
     OR position('budget.evaluation_cap_micro' in reservation_definition) = 0
     OR NOT (
       position('least(cap_micro,budget.cap_micro)' in reservation_definition) > 0
       OR position('account_ai_monthly_limit' in reservation_definition) > 0
     )
     OR NOT EXISTS (
       SELECT 1 FROM fitquest.ai_budget
       WHERE id IS TRUE AND cap_micro = 7000000 AND evaluation_cap_micro = 250000
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Unexpected evaluation ledger baseline';
  END IF;

  ALTER TABLE fitquest.ai_budget
    DROP CONSTRAINT ai_budget_evaluation_cap_micro_check,
    ADD CONSTRAINT ai_budget_evaluation_cap_micro_check
      CHECK (evaluation_cap_micro BETWEEN 1 AND 500000),
    ALTER COLUMN evaluation_cap_micro SET DEFAULT 500000;

  UPDATE fitquest.ai_budget
  SET evaluation_cap_micro = 500000
  WHERE id IS TRUE AND cap_micro = 7000000 AND evaluation_cap_micro = 250000;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Unexpected evaluation ledger update count';
  END IF;
END
$$;
