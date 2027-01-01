from django.db import migrations

TABLES = ["register_place", "register_partnerfeature", "register_openfeature"]


class Migration(migrations.Migration):
    """Printed signs may use a permanent ID for years, so the database itself protects it."""

    dependencies = [("register", "0001_initial"), ("people", "0002_activity_is_permanent")]
    operations = [
        migrations.RunSQL(
            """
            CREATE FUNCTION darsh_keep_uid() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION 'The permanent ID % cannot change', OLD.uid;
            END $$;
            """,
            "DROP FUNCTION darsh_keep_uid();",
        ),
        *(
            migrations.RunSQL(
                f"""
                CREATE TRIGGER keep_uid BEFORE UPDATE ON {t}
                    FOR EACH ROW WHEN (OLD.uid IS DISTINCT FROM NEW.uid) EXECUTE FUNCTION darsh_keep_uid();
                CREATE TRIGGER retire_instead BEFORE DELETE ON {t}
                    FOR EACH ROW EXECUTE FUNCTION darsh_refuse_change();
                """,
                f"DROP TRIGGER keep_uid ON {t}; DROP TRIGGER retire_instead ON {t};",
            )
            for t in TABLES
        ),
    ]
