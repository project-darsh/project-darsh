from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("people", "0001_initial")]
    operations = [
        migrations.RunSQL(
            """
            CREATE FUNCTION darsh_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION 'Rows of % cannot be % once written', TG_TABLE_NAME, lower(TG_OP) || 'd';
            END $$;
            CREATE TRIGGER activity_is_permanent BEFORE UPDATE OR DELETE ON people_activity
                FOR EACH ROW EXECUTE FUNCTION darsh_refuse_change();
            """,
            """
            DROP TRIGGER activity_is_permanent ON people_activity;
            DROP FUNCTION darsh_refuse_change();
            """,
        )
    ]
