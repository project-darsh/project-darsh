from pathlib import Path
from uuid import uuid4

from django.contrib.gis.db import models

from people.models import User
from register.models import City, Layer, Source

MIXED = "mixed"
HOLDS = [(MIXED, "Several kinds"), *Layer.choices]
"""What an uploaded file can hold."""


class Status(models.TextChoices):
    READING = "reading", "Reading the file"
    FAILED = "failed", "Could not be read"
    READY = "ready", "Ready to check"
    SENT = "sent", "Waiting for approval"
    APPLYING = "applying", "Updating the register"
    ACCEPTED = "accepted", "Accepted"
    REJECTED = "rejected", "Rejected"
    CANCELLED = "cancelled", "Cancelled"


class Kind(models.TextChoices):
    NEW = "new", "New"
    CHANGED = "changed", "Changed"
    MISSING = "missing", "Missing in file"
    RETURNED = "returned", "Back in the file"


def file_path(_import, name: str) -> str:
    """Files are kept under a made-up name, because the uploaded one cannot be trusted."""
    return f"imports/{uuid4().hex}{Path(name).suffix.lower()[:8]}"


class DataImport(models.Model):
    """One uploaded GIS file. The register stays as it was until an approver accepts the import."""

    city = models.ForeignKey(City, on_delete=models.PROTECT, related_name="+")
    source = models.ForeignKey(Source, on_delete=models.PROTECT, related_name="imports")
    layer = models.CharField("what it holds", max_length=10, choices=HOLDS)
    data_date = models.DateField("date of the data")
    file = models.FileField(upload_to=file_path)
    file_name = models.CharField(max_length=200)
    status = models.CharField(max_length=10, choices=Status, default=Status.READING)
    message = models.TextField(blank=True, help_text="What went wrong, or why it was rejected.")

    records = models.PositiveIntegerField(default=0)
    unchanged = models.PositiveIntegerField(default=0)
    matched_by = models.CharField(max_length=100, blank=True, help_text="The column that holds the source's own IDs.")
    name_columns = models.JSONField(default=dict, help_text="The columns with names, and the language of each.")
    groups = models.JSONField(default=list, help_text="A mixed file only: what it holds, and how it was sorted.")
    choices = models.JSONField(default=dict, help_text="A mixed file only: what editors decided, by group.")
    layers = models.JSONField(default=list, help_text="The kinds of data that were compared.")
    covered = models.PolygonField(
        null=True, help_text="A mixed file only: the area it covers. Records elsewhere are not missing from it."
    )
    problems = models.JSONField(default=list, help_text="Rows that were left out, and why.")
    problem_count = models.PositiveIntegerField(default=0)

    register_state = models.CharField(max_length=40, blank=True, help_text="What the register held at the comparison.")

    uploaded_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    # Everyone who uploaded it, chose its changes or sent it. None of them may approve it, unless it is CDSA's own data.
    contributors = models.ManyToManyField(User, related_name="+")
    decided_by = models.ForeignKey(User, null=True, on_delete=models.PROTECT, related_name="+")
    decided_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return f"{self.file_name} (import {self.pk})"


class Difference(models.Model):
    """One way in which the file differs from the register. Applied differences are the history of a record."""

    data_import = models.ForeignKey(DataImport, on_delete=models.CASCADE, related_name="differences")
    kind = models.CharField(max_length=10, choices=Kind)
    layer = models.CharField(max_length=10, choices=Layer)
    uid = models.CharField(max_length=16, blank=True, db_index=True)
    source_ref = models.CharField(max_length=200, blank=True)
    names = models.JSONField(default=dict, help_text="By language.")
    type = models.CharField(max_length=20, blank=True)
    # Either {"field": "name_en", "before": "...", "after": "..."}
    # or {"field": "position", "metres": 14, "direction": "north-east"}.
    changes = models.JSONField(default=list)
    values = models.JSONField(default=dict, help_text="What the file says.")
    old_geometry = models.GeometryField(null=True)
    new_geometry = models.GeometryField(null=True)
    doubtful = models.BooleanField(
        default=False, help_text="Looks like a different place with the same ID, or like the same place twice."
    )
    include = models.BooleanField(default=True)
    applied = models.BooleanField(default=False)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.get_kind_display()} {self.uid or self.source_ref}"
