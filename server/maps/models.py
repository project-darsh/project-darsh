from datetime import timedelta

from django.contrib.postgres.fields import ArrayField
from django.contrib.postgres.indexes import GinIndex
from django.db import models
from django.utils import timezone

from people.models import User
from register.models import City

LOCK_TIME = timedelta(minutes=2)
"""An open editor renews its lock well within this time. A closed or sleeping computer lets it run out."""
ONE_VERSION = timedelta(minutes=10)
"""Saves by one person within this time of each other's start become one entry in the version list."""


class Project(models.Model):
    """A set of canvases that share colours and fonts."""

    uid = models.CharField("permanent ID", max_length=16, unique=True, editable=False)
    name = models.CharField(max_length=120)
    city = models.ForeignKey(City, on_delete=models.PROTECT, related_name="+")
    colors = models.JSONField(default=dict, blank=True)
    languages = models.JSONField(null=True, blank=True, help_text="Its languages in their order, with size and font.")
    words = models.JSONField(default=dict, blank=True, help_text="Names and words that differ from the register.")
    style = models.JSONField(null=True, blank=True, help_text="The style that new canvases start with.")
    created_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return f"{self.name} ({self.uid})"


class Canvas(models.Model):
    """One finished sheet, usually one face of a sign."""

    uid = models.CharField("permanent ID", max_length=16, unique=True, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="canvases")
    name = models.CharField(max_length=120)
    format = models.PositiveSmallIntegerField(default=1)
    scene = models.JSONField()
    version = models.PositiveIntegerField(default=1)
    # Permanent IDs of the map records inside its map frames, to find the maps that a change affects.
    # Buildings are left out: there are thousands, and nobody corrects them one by one.
    uses = ArrayField(models.CharField(max_length=16), default=list)

    # The style and the pack items that the canvas takes from the library.
    parts = ArrayField(models.CharField(max_length=20), default=list)

    lock_by = models.ForeignKey(User, null=True, on_delete=models.PROTECT, related_name="+")
    lock_token = models.CharField(max_length=40, blank=True)
    lock_until = models.DateTimeField(null=True)

    created_at = models.DateTimeField(auto_now_add=True)
    saved_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    saved_at = models.DateTimeField(default=timezone.now)
    removed_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["id"]
        verbose_name_plural = "canvases"
        indexes = [GinIndex(fields=["uses"], name="canvas_uses"), GinIndex(fields=["parts"], name="canvas_parts")]

    def __str__(self):
        return f"{self.name} ({self.uid})"

    @property
    def locked(self) -> bool:
        return bool(self.lock_token and self.lock_until and self.lock_until > timezone.now())


class Proof(models.Model):
    """One set of print files, made in the background from a saved canvas."""

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"
        MAKING = "making", "Being made"
        READY = "ready", "Ready"
        FAILED = "failed", "Failed"

    UNFINISHED = (Status.WAITING, Status.MAKING)

    canvas = models.ForeignKey(Canvas, on_delete=models.CASCADE, related_name="proofs")
    number = models.PositiveIntegerField(help_text="The canvas version that it shows.")
    name = models.CharField(max_length=120)
    scene = models.JSONField()
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    step = models.CharField(max_length=80, blank=True)
    message = models.CharField(max_length=500, blank=True, help_text="Why it failed.")
    checks = models.JSONField(default=list, help_text="What the map design rules say, each with its level.")
    warnings = models.JSONField(default=list, help_text="What the printer should know, such as converted colours.")
    pdf = models.FileField(upload_to="proofs", blank=True)
    svg = models.FileField(upload_to="proofs", blank=True)
    made_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    made_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return f"{self.canvas_id} version {self.number}, proof {self.pk}"


class CanvasVersion(models.Model):
    """What a canvas looked like after a stretch of work by one person."""

    canvas = models.ForeignKey(Canvas, on_delete=models.CASCADE, related_name="versions")
    number = models.PositiveIntegerField(help_text="The canvas version that this entry holds.")
    name = models.CharField(max_length=120)
    format = models.PositiveSmallIntegerField()
    scene = models.JSONField()
    saved_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    started_at = models.DateTimeField()
    saved_at = models.DateTimeField()

    class Meta:
        ordering = ["-number"]
        constraints = [models.UniqueConstraint(fields=["canvas", "number"], name="one_entry_per_version")]

    def __str__(self):
        return f"{self.canvas_id} version {self.number}"


class MapFill(models.Model):
    """What lies in one area, collected by a background job. Kept for a while, because many people ask for the same."""

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"
        READY = "ready", "Ready"
        TOO_MUCH = "too_much", "Too much"
        FAILED = "failed", "Failed"

    key = models.CharField(max_length=64, unique=True, help_text="The area, its layers and the state of the register.")
    city = models.ForeignKey(City, on_delete=models.CASCADE, related_name="+")
    box = ArrayField(models.FloatField())
    layers = ArrayField(models.CharField(max_length=20))
    ids = ArrayField(models.CharField(max_length=16), default=list, help_text="Places whose names are asked for.")
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    message = models.CharField(max_length=300, blank=True)
    data = models.BinaryField(null=True, help_text="The answer as JSON, compressed.")
    asked_at = models.DateTimeField()

    def __str__(self):
        return f"{self.city_id} {self.box}"
