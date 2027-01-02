import pytest
from conftest import geojson, place
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import DatabaseError, transaction
from procrastinate.contrib.django.models import ProcrastinateJob
from rest_framework.test import APIClient

from imports.tasks import apply_import, read_import
from people.models import Activity, User
from register.models import City, Place

FILE = geojson(place("t1", "Toilet", "शौचालय"), place("h1", "Hospital", "रुग्णालय", "hospital", at=(60, 0)))


def send_file(client, town, source, **extra):
    data = {"file": SimpleUploadedFile("town.geojson", FILE), "city": town.code, "source": source.pk,
            "layer": "places", "data_date": "2026-12-01", **extra}  # fmt: skip
    return client.post("/api/imports", data, format="multipart")


@pytest.fixture
def waiting(as_, town, source):
    """An import that an editor has sent for approval."""
    made = send_file(as_("editor"), town, source)
    assert made.status_code == 201, made.data
    read_import(made.data["id"])
    assert as_("editor").post(f"/api/imports/{made.data['id']}/send").status_code == 200
    return made.data["id"]


def test_from_upload_to_register(as_, waiting):
    approver = as_("approver")
    assert approver.get(f"/api/imports/{waiting}").data["may_decide"] is True
    assert approver.post(f"/api/imports/{waiting}/accept").data["status"] == "applying"
    assert ProcrastinateJob.objects.filter(task_name="imports.tasks.apply_import").count() == 1
    apply_import(waiting)
    done = approver.get(f"/api/imports/{waiting}").data
    assert done["status"] == "accepted" and done["decided_by"] == "approver"
    found = approver.get("/api/places", {"search": "रुग्णालय"}).data["results"]
    assert [p["uid"] for p in found] == ["TST-P-00002"]
    near = approver.get("/api/places/TST-P-00002/nearby").data
    assert [(n["uid"], [round(v) for v in n["lines"][0][0]]) for n in near] == [("TST-P-00001", [-60, 0])]


def test_an_editor_cannot_accept(as_, waiting):
    assert as_("editor").post(f"/api/imports/{waiting}/accept").status_code == 403
    assert not Place.objects.exists()


def test_nobody_approves_their_own_import(as_, town, source):
    made = send_file(as_("admin"), town, source).data["id"]
    read_import(made)
    as_("admin").post(f"/api/imports/{made}/send")
    refused = as_("admin").post(f"/api/imports/{made}/accept")
    assert refused.status_code == 403 and "someone else" in refused.data["message"]
    assert as_("admin2").post(f"/api/imports/{made}/accept").status_code == 200


def test_cdsa_accepts_its_own_import(as_, town, source):
    source.from_cdsa = True
    source.save()
    made = send_file(as_("admin"), town, source).data["id"]
    read_import(made)
    assert as_("admin").post(f"/api/imports/{made}/accept").status_code == 409
    sent = as_("admin").post(f"/api/imports/{made}/send")
    assert sent.data["may_decide"] is True
    assert as_("admin").post(f"/api/imports/{made}/accept").status_code == 200


def test_an_editor_accepts_cdsas_own_data(as_, waiting, source):
    assert as_("editor").get(f"/api/imports/{waiting}").data["may_decide"] is False
    source.from_cdsa = True
    source.save()
    assert as_("editor").get(f"/api/imports/{waiting}").data["may_decide"] is True
    assert as_("editor").post(f"/api/imports/{waiting}/accept").data["status"] == "applying"


def test_only_the_lists_page_marks_a_source_as_cdsas(as_, source):
    answer = as_("editor").patch(f"/api/sources/{source.pk}", {"from_cdsa": True}, format="json")
    assert answer.status_code == 200 and answer.data["from_cdsa"] is False


def test_choosing_changes_counts_as_working_on_it(as_, town, source):
    made = send_file(as_("editor"), town, source).data["id"]
    read_import(made)
    first = as_("admin").get(f"/api/imports/{made}/differences").data["results"][0]["id"]
    changed = as_("admin").patch(f"/api/imports/{made}/differences/{first}", {"include": False}, format="json")
    assert changed.data["include"] is False
    as_("editor").post(f"/api/imports/{made}/send")
    assert as_("admin").post(f"/api/imports/{made}/accept").status_code == 403


def test_only_the_approver_changes_a_sent_import(as_, waiting):
    first = as_("editor").get(f"/api/imports/{waiting}/differences").data["results"][0]["id"]
    url = f"/api/imports/{waiting}/differences/{first}"
    assert as_("editor").patch(url, {"include": False}, format="json").status_code == 403
    assert as_("approver").patch(url, {"include": False}, format="json").status_code == 200
    as_("approver").post(f"/api/imports/{waiting}/accept")
    apply_import(waiting)
    assert Place.objects.count() == 1


def test_an_approver_cannot_upload(as_, town, source):
    assert send_file(as_("approver"), town, source).status_code == 403


def test_a_decided_import_cannot_be_decided_again(as_, waiting):
    approver = as_("approver")
    assert approver.post(f"/api/imports/{waiting}/reject", {}, format="json").status_code == 400
    done = approver.post(f"/api/imports/{waiting}/reject", {"comment": "Wrong area"}, format="json")
    assert done.data["message"] == "Wrong area"
    assert approver.post(f"/api/imports/{waiting}/accept").status_code == 409


def test_a_change_of_another_import_cannot_be_reached(as_, waiting, town, source):
    other = send_file(as_("editor"), town, source).data["id"]
    read_import(other)
    row = as_("editor").get(f"/api/imports/{waiting}/differences").data["results"][0]["id"]
    assert as_("editor").patch(f"/api/imports/{other}/differences/{row}", {"include": False}).status_code == 404


def test_small_map(as_, waiting):
    row = as_("editor").get(f"/api/imports/{waiting}/differences").data["results"][0]["id"]
    small = as_("approver").get(f"/api/imports/{waiting}/differences/{row}/map").data
    assert small == {"before": [], "after": [[[0.0, 0.0]]], "nearby": []}


def test_refuses_a_date_in_the_future(as_, town, source):
    refused = send_file(as_("editor"), town, source, data_date="2999-01-01")
    assert "future" in refused.data["fields"]["data_date"]


def test_signing_in(people):
    client = APIClient(enforce_csrf_checks=True)
    assert client.get("/api/session").data == {"user": None}
    token = {"HTTP_X_CSRFTOKEN": client.cookies["csrftoken"].value}
    right = {"email": "Editor@example.org", "password": "a long password"}
    assert client.post("/api/session", right, format="json").status_code == 403
    assert client.post("/api/session", {**right, "password": "no"}, format="json", **token).status_code == 400
    assert client.post("/api/session", right, format="json", **token).data["user"]["role"] == "editor"
    assert client.get("/api/places").status_code == 200
    token = {"HTTP_X_CSRFTOKEN": client.cookies["csrftoken"].value}
    assert client.delete("/api/session", **token).status_code == 204
    assert client.get("/api/places").status_code == 403


def test_a_closed_account_cannot_sign_in(people):
    User.objects.filter(email="editor@example.org").update(is_active=False)
    data = {"email": "editor@example.org", "password": "a long password"}
    assert APIClient().post("/api/session", data, format="json").status_code == 400


def test_guessing_is_slowed_down(people):
    data = {"email": "editor@example.org", "password": "guess"}
    codes = [APIClient().post("/api/session", data, format="json").status_code for _ in range(11)]
    assert codes == [400] * 10 + [429]


@pytest.mark.parametrize("url", ["places", "imports", "sources", "cities", "location-types"])
def test_nothing_is_public(db, url):
    assert APIClient().get(f"/api/{url}").status_code == 403


def test_the_database_protects_history_and_ids(as_, waiting, people):
    as_("approver").post(f"/api/imports/{waiting}/accept")
    apply_import(waiting)
    for attempt in (
        lambda: Activity.objects.all().delete(),
        lambda: Activity.objects.update(action="x"),
        lambda: Place.objects.filter(uid="TST-P-00001").update(uid="TST-P-00009"),
        lambda: Place.objects.filter(uid="TST-P-00001")._raw_delete("default"),
    ):
        with pytest.raises(DatabaseError), transaction.atomic():
            attempt()


def test_admin_lists_open(people, client):
    client.force_login(people["admin"])
    for page in (
        "people/user/",
        "people/user/add/",
        "people/activity/",
        "register/source/",
        "register/city/PUN/change/",
    ):
        assert client.get(f"/django-admin/{page}").status_code == 200
    client.force_login(people["editor"])
    assert client.get("/django-admin/people/user/").status_code == 302


def test_migrations_are_complete(db):
    from django.core.management import call_command

    call_command("makemigrations", check=True, dry_run=True, verbosity=0)


NAGPUR = {
    "code": "NGP", "languages": ["mr", "en"], "names": {"en": "Nagpur", "mr": "नागपूर"},
    "west": 78.9, "south": 21.0, "east": 79.25, "north": 21.3,
}  # fmt: skip


def test_an_admin_adds_a_city(as_, db):
    assert as_("editor").post("/api/cities", NAGPUR, format="json").status_code == 403
    admin = as_("admin")
    made = admin.post("/api/cities", NAGPUR, format="json")
    assert made.status_code == 201, made.json()
    city = City.objects.get(code="NGP")
    assert (city.srid, city.label, city.name("mr")) == (32644, "Nagpur", "नागपूर")
    assert Activity.objects.filter(action="added city").exists()
    assert "Another city" in str(admin.post("/api/cities", NAGPUR, format="json").json())


@pytest.mark.parametrize(
    ("change", "says"),
    [
        ({"south": 21.3, "north": 21.0}, "larger number than the south"),
        ({"east": 97.25}, "too large for a city"),
        ({"code": "Np"}, "three capital letters"),
        ({"names": {"mr": "नागपूर"}}, "English name"),
        ({"languages": ["xx"]}, "not the code of a language"),
    ],
)
def test_a_wrong_city_is_refused(as_, db, change, says):
    answer = as_("admin").post("/api/cities", {**NAGPUR, **change}, format="json")
    assert answer.status_code == 400 and says in str(answer.json())
