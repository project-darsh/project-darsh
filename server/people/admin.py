from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.forms import AdminUserCreationForm
from django.contrib.auth.models import Group

from .models import Activity, User, log

admin.site.unregister(Group)


class NewUserForm(AdminUserCreationForm):
    class Meta:
        model = User
        fields = ["email", "name", "role"]


@admin.register(User)
class PeopleAdmin(UserAdmin):
    add_form = NewUserForm
    list_display = ["name", "email", "role", "is_active", "last_login"]
    list_filter = ["role", "is_active"]
    search_fields = ["name", "email"]
    ordering = ["name"]
    filter_horizontal = []
    fieldsets = [(None, {"fields": ["email", "password", "name", "role", "is_active"]})]
    add_fieldsets = [(None, {"fields": ["email", "name", "role", "usable_password", "password1", "password2"]})]

    def has_delete_permission(self, request, obj=None):
        return False

    def save_model(self, request, obj, form, change):
        before = None
        if change:
            old = User.objects.get(pk=obj.pk)
            before = {"name": old.name, "email": old.email, "role": old.role, "open": old.is_active}
        super().save_model(request, obj, form, change)
        log(request.user, "changed account" if change else "added account", obj.email, before)


@admin.register(Activity)
class ActivityAdmin(admin.ModelAdmin):
    list_display = ["at", "user", "action", "item"]
    list_select_related = ["user"]
    search_fields = ["action", "item", "user__name"]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
