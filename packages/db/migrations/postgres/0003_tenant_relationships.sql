-- RLS checks the inserted row's workspace but a scalar FK alone also accepts
-- a valid ID from a different workspace. Place a second, tenant-aware check on
-- every tenant-to-tenant relation. Existing FKs retain their cascade behavior.
DO $$
DECLARE
  rel RECORD;
  fk RECORD;
  constraint_name TEXT;
BEGIN
  FOR rel IN
    SELECT DISTINCT r.relname AS target
      FROM pg_constraint c
      JOIN pg_class r ON c.confrelid = r.oid
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
       AND r.relname NOT IN ('users','workspaces') AND cardinality(c.conkey)=1
  LOOP
    EXECUTE format('CREATE UNIQUE INDEX %I ON public.%I(workspace_id,id)',
                   'uq_tenant_' || rel.target,rel.target);
  END LOOP;
  FOR fk IN
    SELECT src.relname AS source, dst.relname AS target, a.attname AS col
      FROM pg_constraint c
      JOIN pg_class src ON src.oid = c.conrelid
      JOIN pg_class dst ON dst.oid = c.confrelid
      JOIN pg_attribute a ON a.attrelid=src.oid AND a.attnum=c.conkey[1]
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
       AND dst.relname NOT IN ('users','workspaces') AND cardinality(c.conkey)=1
  LOOP
    constraint_name := 'tenant_fk_' || fk.col;
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I
                    FOREIGN KEY(workspace_id, %I) REFERENCES public.%I(workspace_id,id)
                    DEFERRABLE INITIALLY DEFERRED NOT VALID',
                   fk.source,constraint_name,fk.col,fk.target);
    EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I',fk.source,constraint_name);
  END LOOP;
END
$$;
