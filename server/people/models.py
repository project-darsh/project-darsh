from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models


class Role(models.TextChoices):
    EDITOR = "editor", "Editor"
    APPROVER = "approver", "Approver"
    ADMIN = "admin", "Admin"


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra):
        user = self.model(email=self.normalize_email(email).lower(), **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None, **extra):
        return self.create_user(email, password, **{**extra, "role": Role.ADMIN})

    def get_by_natural_key(self, email):
        return self.get(email__iexact=email)


class User(AbstractBaseUser, PermissionsMixin):
    """Accounts are closed (is_active off), never deleted, so the history of each map stays complete."""

    email = models.EmailField(unique=True)
    name = models.CharField(max_length=120)
    role = models.CharField(max_length=10, choices=Role, default=Role.EDITOR)
    is_active = models.BooleanField("account open", default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    objects = UserManager()
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["name"]

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        # The role decides who may open Django's own lists, so the two cannot drift apart.
        self.is_superuser = self.role == Role.ADMIN
        super().save(*args, **kwargs)

    @property
    def is_staff(self):
        return self.role == Role.ADMIN

    @property
    def can_edit(self):
        return self.role in (Role.EDITOR, Role.ADMIN)

    @property
    def can_approve(self):
        return self.role in (Role.APPROVER, Role.ADMIN)


class Activity(models.Model):
    """Who did what and when. The database itself refuses to change or delete a row."""

    at = models.DateTimeField(auto_now_add=True, db_index=True)
    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    action = models.CharField(max_length=60)
    item = models.CharField(max_length=200)
    before = models.JSONField(null=True)

    class Meta:
        ordering = ["-id"]
        verbose_name_plural = "activity log"

    def __str__(self):
        return f"{self.user} {self.action} {self.item}"


def log(user: User, action: str, item: object, before: object = None) -> None:
    Activity.objects.create(user=user, action=action, item=str(item)[:200], before=before)
