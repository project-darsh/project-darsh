from django.contrib.gis.geos import Polygon
from django.db import migrations

TYPES = [
    ("metro", "Metro station", "मेट्रो स्थानक", ["station", "subway", "metro station"]),
    ("stop", "Bus stop", "बस थांबा", ["bus_stop", "bus stop", "platform"]),
    ("toilet", "Toilet", "शौचालय", ["toilets", "public toilet"]),
    ("hospital", "Hospital", "रुग्णालय", ["clinic", "doctors"]),
    ("school", "School or library", "शाळा किंवा ग्रंथालय", ["school", "college", "university", "library"]),
    ("garden", "Garden", "उद्यान", ["park", "garden"]),
]


def add(apps, schema_editor):
    city = apps.get_model("register", "City")
    # A box around Pune and Pimpri-Chinchwad.
    bounds = Polygon.from_bbox((73.6, 18.3, 74.15, 18.8))
    bounds.srid = 4326
    city.objects.create(code="PUN", name_en="Pune", name_mr="पुणे", srid=32643, bounds=bounds)
    kind = apps.get_model("register", "LocationType")
    for code, en, mr, words in TYPES:
        kind.objects.create(code=code, name_en=en, name_mr=mr, file_words=words)


class Migration(migrations.Migration):
    dependencies = [("register", "0002_permanent_ids")]
    operations = [migrations.RunPython(add, migrations.RunPython.noop)]
