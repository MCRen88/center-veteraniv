-- Migration 014: applications are submitted only through the api service.
--
-- Since this release the api service (POST /api/applications) verifies the applicant's
-- KEP signature with the IIT library and then calls submit_application() with the
-- service_role key, storing the verification result in signature_details.
-- If anon could still call submit_application() directly, anyone could store an
-- application with forged "verified" signature details. Idempotent.

REVOKE ALL ON FUNCTION public.submit_application(jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.submit_application(jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_application(jsonb) TO service_role;
