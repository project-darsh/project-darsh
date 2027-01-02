from django.contrib.postgres.fields import ArrayField
from django.db import models

from people.models import User

CODE = "LIB"
"""Stands where other permanent IDs have their city, because every city shares one library."""


class Shared(models.Model):
    """Something in the library. Retired things are no longer offered, but stay on the canvases that use them."""

    uid = models.CharField("permanent ID", max_length=16, unique=True, editable=False)
    added_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    added_at = models.DateTimeField(auto_now_add=True)
    retired_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        abstract = True
        ordering = ["id"]

    def __str__(self):
        return self.uid

    def may_change(self, user: User) -> bool:
        return user.is_staff or (user.can_edit and self.added_by_id == user.pk)


class Style(Shared):
    """A named set of rules for how a map looks. The rules are in its versions."""


class StyleVersion(models.Model):
    """Once shared, a version never changes, because finished canvases depend on it."""

    style = models.ForeignKey(Style, on_delete=models.CASCADE, related_name="versions")
    number = models.PositiveIntegerField()
    name = models.CharField(max_length=60)
    note = models.CharField(max_length=200, blank=True, help_text="When to use this style.")
    rules = models.JSONField()
    shared_at = models.DateTimeField(null=True)
    saved_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    saved_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-number"]
        constraints = [
            models.UniqueConstraint(fields=["style", "number"], name="one_style_version_per_number"),
            models.UniqueConstraint(fields=["style"], condition=models.Q(shared_at=None), name="one_draft_per_style"),
        ]

    def __str__(self):
        return f"{self.name}, version {self.number}"


class Pack(Shared):
    """Icons, drawings and logos that came together."""

    name = models.CharField(max_length=80)
    owner = models.CharField(max_length=120)
    source = models.CharField(max_length=200, blank=True)
    licence = models.CharField(max_length=120, blank=True, help_text="Without one, the pack works in drafts only.")


class PackItem(models.Model):
    """One drawing. It never changes: a new drawing with the same name is a new item, and the pack points to it."""

    pack = models.ForeignKey(Pack, on_delete=models.CASCADE, related_name="items")
    name = models.CharField(max_length=80)
    view_box = ArrayField(models.FloatField(), size=4)
    svg = models.TextField(blank=True, help_text="Cleaned, and empty for a PNG.")
    picture = models.FileField(upload_to="library/pictures", blank=True)
    one_colour = models.BooleanField(default=False, help_text="Takes the colour of its layer. White stays white.")

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.name

    @property
    def code(self) -> str:
        """What a canvas calls it."""
        return f"i{self.pk}"


class PackVersion(models.Model):
    pack = models.ForeignKey(Pack, on_delete=models.CASCADE, related_name="versions")
    number = models.PositiveIntegerField()
    items = ArrayField(models.BigIntegerField())
    made_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    made_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-number"]
        constraints = [models.UniqueConstraint(fields=["pack", "number"], name="one_pack_version_per_number")]

    def __str__(self):
        return f"{self.pack}, version {self.number}"


class Font(Shared):
    """A family that Darsh keeps its own copy of. The files never change, so labels on a finished sign cannot move."""

    family = models.CharField(max_length=80, unique=True)
    scripts = ArrayField(
        models.CharField(max_length=5), help_text="Scripts whose letters it has, such as latin, deva or taml."
    )
    from_google = models.BooleanField(default=False)
    licence = models.CharField(max_length=120)
    licence_text = models.TextField(blank=True)
    proof = models.FileField(upload_to="library/licences", blank=True)
    regular = models.FileField(upload_to="library/fonts")
    bold = models.FileField(upload_to="library/fonts", blank=True)
