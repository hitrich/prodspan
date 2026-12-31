-- Login's only pre-tenant membership lookup. No roles for inactive identities.
CREATE OR REPLACE FUNCTION prodspan_user_memberships(p_user_id UUID)
RETURNS TABLE(workspace_id UUID, name TEXT, slug TEXT, role workspace_role)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT w.id, w.name, w.slug, m.role
    FROM public.workspace_members m
    JOIN public.workspaces w ON m.workspace_id = w.id
    JOIN public.users u ON u.id = m.user_id
   WHERE u.id = p_user_id AND u.deleted_at IS NULL
     AND w.deleted_at IS NULL AND m.deleted_at IS NULL
   ORDER BY m.joined_at, w.id;
$$;
REVOKE EXECUTE ON FUNCTION prodspan_user_memberships(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prodspan_user_memberships(UUID) TO prodspan_app;
