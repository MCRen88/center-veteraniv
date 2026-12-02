-- Migration 015: remove email OTP verification requirement from submit_application().
--
-- Applications are already verified by the applicant's qualified electronic signature (KEP)
-- on the server (POST /api/applications). Email confirmation codes are no longer required.
-- Only service_role may execute submit_application() (same restriction as migration 014).

CREATE OR REPLACE FUNCTION public.submit_application(p jsonb)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := lower(trim(p ->> 'email'));
  v_number text;
BEGIN
  IF coalesce(trim(p ->> 'lname'), '') = '' OR coalesce(trim(p ->> 'fname'), '') = ''
     OR coalesce(v_email, '') = '' OR coalesce(trim(p ->> 'phone'), '') = ''
     OR coalesce(p ->> 'birthdate', '') = '' THEN
    RAISE EXCEPTION 'missing_required_fields';
  END IF;

  -- Old numbers were random, so skip any sequence value that is already taken.
  LOOP
    v_number := 'ЗЯ-' || extract(year FROM now())::int || '-' || lpad(nextval('public.application_number_seq')::text, 4, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.applications WHERE app_number = v_number);
  END LOOP;

  INSERT INTO public.applications (
    app_number, lname, fname, mname, birthdate, passport, phone, email, level, education,
    experience, status, signature_details, email_verified
  ) VALUES (
    v_number,
    trim(p ->> 'lname'),
    trim(p ->> 'fname'),
    nullif(trim(p ->> 'mname'), ''),
    (p ->> 'birthdate')::date,
    nullif(trim(p ->> 'passport'), ''),
    trim(p ->> 'phone'),
    v_email,
    coalesce(p ->> 'level', ''),
    coalesce(p ->> 'education', ''),
    coalesce(nullif(p ->> 'experience', '')::integer, 0),
    'pending',
    p -> 'signature_details',
    false
  );

  RETURN v_number;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_application(jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.submit_application(jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_application(jsonb) TO service_role;
