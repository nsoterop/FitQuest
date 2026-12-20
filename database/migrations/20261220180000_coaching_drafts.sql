-- Opt-in coaching drafts and a source for trackable weeks. Existing rows keep a null source.
SET LOCAL lock_timeout='5s';
ALTER TABLE fitquest.training_summaries ADD COLUMN coaching_source jsonb
  CHECK (coaching_source IS NULL OR (jsonb_typeof(coaching_source)='object' AND octet_length(coaching_source::text)<=24000));
CREATE TABLE fitquest.coaching_drafts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft)='object' AND octet_length(draft::text)<=160000)
);
ALTER TABLE fitquest.coaching_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitquest.coaching_drafts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fitquest.coaching_drafts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON fitquest.coaching_drafts TO fitquest_app;
CREATE POLICY owner_only ON fitquest.coaching_drafts TO fitquest_app
  USING (user_id=nullif(current_setting('fitquest.user_id',true),'')::uuid)
  WITH CHECK (user_id=nullif(current_setting('fitquest.user_id',true),'')::uuid);
