import json

import pytest
from django.contrib.gis.geos import Point, Polygon
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient

from imports.models import DataImport
from imports.tasks import apply_import, read_import
from people.models import Role, User
from register.models import City, CityName, Source

LON, LAT = 72.5, 17.0


@pytest.fixture(autouse=True)
def _setup(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    settings.PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    cache.clear()


@pytest.fixture
def town(db):
    bounds = Polygon.from_bbox((72.4, 16.9, 72.6, 17.1))
    bounds.srid = 4326
    city = City.objects.create(code="TST", bounds=bounds)
    for language, text in (("en", "Test town"), ("mr", "चाचणी नगर")):
        CityName.objects.create(city=city, language=language, text=text)
    return city


@pytest.fixture
def source(db):
    return Source.objects.create(name="Survey", licence="Own work")


@pytest.fixture
def osm(db):
    return Source.objects.create(name="OpenStreetMap", licence="ODbL 1.0", open_map_data=True)


@pytest.fixture
def people(db):
    return {
        name: User.objects.create_user(f"{name}@example.org", "a long password", name=name, role=role)
        for name, role in {
            "editor": Role.EDITOR, "approver": Role.APPROVER, "admin": Role.ADMIN, "admin2": Role.ADMIN,
        }.items()
    }  # fmt: skip


@pytest.fixture
def as_(people):
    def client(name):
        c = APIClient()
        c.force_authenticate(people[name])
        return c

    return client


def spot(east=0.0, north=0.0):
    """A position so many metres from the middle of the test town."""
    p = Point(LON, LAT, srid=4326).transform(32643, clone=True)
    return list(Point(p.x + east, p.y + north, srid=32643).transform(4326, clone=True).coords)


def place(ref, en, mr="", type="toilet", at=(0, 0), **extra):
    fields = {"name_en": en, "name_mr": mr, "type": type, **extra}
    if ref is not None:
        fields["id"] = ref
    return {"type": "Feature", "properties": fields, "geometry": {"type": "Point", "coordinates": spot(*at)}}


def shape(ref, kind, points, **fields):
    line = [spot(*p) for p in points]
    if ref is not None:
        fields["id"] = ref
    coordinates = [line] if kind == "Polygon" else line
    return {"type": "Feature", "properties": fields, "geometry": {"type": kind, "coordinates": coordinates}}


def geojson(*features):
    return json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False).encode()


@pytest.fixture
def upload(town, source, people):
    """Uploads a file as the background worker sees it, and reads it."""

    def run(data: bytes, name="file.geojson", layer="places", source=source, by="editor"):
        data_import = DataImport.objects.create(
            city=town, source=source, layer=layer, data_date=timezone.localdate(), file_name=name,
            file=SimpleUploadedFile(name, data), uploaded_by=people[by],
        )  # fmt: skip
        data_import.contributors.add(people[by])
        read_import(data_import.pk)
        data_import.refresh_from_db()
        return data_import

    return run


@pytest.fixture
def accept(people):
    def run(data_import):
        DataImport.objects.filter(pk=data_import.pk).update(status="applying", decided_by=people["approver"])
        apply_import(data_import.pk)
        data_import.refresh_from_db()
        return data_import

    return run
