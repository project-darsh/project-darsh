from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("register", "0007_move_names")]
    operations = [
        migrations.RemoveField(model, field)
        for model in ("city", "locationtype", "openfeature", "partnerfeature")
        for field in ("name_en", "name_mr")
    ]
