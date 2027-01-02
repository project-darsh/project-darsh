"""Names move from two fixed columns to one row for each language."""

from django.db import migrations
from django.utils import timezone

# The same words as in packages/engine/src/words.ts.
WORDS = {
    "here": ("Beside the red mark on a map.", "You are here", "तुम्ही येथे आहात"),
    "key": ("Title of the list that explains the symbols.", "Key", "सूची"),
    "metroline": ("In the key, beside the line of the metro.", "Metro line", "मेट्रो मार्ग"),
    "walk": ("In the key. {n} stands for the number of minutes.", "{n} minutes’ walk", "{n} मिनिटे चालत"),
}


def move(apps, schema_editor):
    def model(name):
        return apps.get_model("register", name)

    now = timezone.now()
    for owner, name, field in (
        ("City", "CityName", "city"),
        ("LocationType", "TypeName", "type"),
        ("PartnerFeature", "PartnerName", "feature"),
        ("OpenFeature", "OpenName", "feature"),
    ):
        rows = []
        for r in model(owner).objects.iterator(chunk_size=2000):
            for language, text in (("en", r.name_en), ("mr", r.name_mr)):
                if not text:
                    continue
                # Streets were approved with their import. Nobody has checked the Marathi of the lists yet.
                approved = r.updated_at if field == "feature" else now if language == "en" else None
                rows.append(model(name)(**{field: r}, language=language, text=text, approved_at=approved))
            if len(rows) > 2000:
                model(name).objects.bulk_create(rows)
                rows = []
        model(name).objects.bulk_create(rows)
    for code, (note, en, mr) in WORDS.items():
        word = model("Word").objects.create(code=code, note=note)
        model("WordText").objects.create(word=word, language="en", text=en, approved_at=now)
        model("WordText").objects.create(word=word, language="mr", text=mr)


class Migration(migrations.Migration):
    dependencies = [("register", "0006_languages")]
    operations = [migrations.RunPython(move)]
