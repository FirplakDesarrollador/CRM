-- INC-2026-023: reassigning an opportunity went back to the account owner.
--
-- The app saves with upsert (INSERT ... ON CONFLICT (id) DO UPDATE). PostgreSQL runs
-- BEFORE INSERT triggers for that INSERT attempt even when the row already exists, and
-- the DO UPDATE then writes the trigger-modified values. This trigger replaced
-- owner_user_id (opportunities) / created_by (contacts) with the account owner, so every
-- edit or reassignment of an existing row was overwritten with the account owner.
--
-- Now it only applies to rows that do not exist yet (real creations).

CREATE OR REPLACE FUNCTION public.enforce_children_ownership_on_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_owner_user_id uuid;
    v_exists boolean;
BEGIN
    IF NEW.id IS NOT NULL THEN
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE id = $1)', TG_TABLE_SCHEMA, TG_TABLE_NAME)
            INTO v_exists
            USING NEW.id;
        IF v_exists THEN
            RETURN NEW;
        END IF;
    END IF;

    IF NEW.account_id IS NOT NULL THEN
        SELECT owner_user_id INTO v_owner_user_id FROM "CRM_Cuentas" WHERE id = NEW.account_id;
        IF v_owner_user_id IS NOT NULL THEN
            IF TG_TABLE_NAME = 'CRM_Oportunidades' THEN
                NEW.owner_user_id := v_owner_user_id;
            ELSIF TG_TABLE_NAME = 'CRM_Contactos' THEN
                NEW.created_by := v_owner_user_id;
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
