from django.contrib.gis import admin

from .models import City, LocationType, Sign, Source


class NoDelete:
    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(City)
class CityAdmin(NoDelete, admin.ModelAdmin):
    # The boundary is set with the setup command, because Django's map picker loads scripts from other websites.
    list_display = ["code", "name_en", "name_mr"]
    fields = ["code", "name_en", "name_mr", "srid"]
    readonly_fields = ["code", "srid"]

    def has_add_permission(self, request):
        return False


@admin.register(LocationType)
class LocationTypeAdmin(NoDelete, admin.ModelAdmin):
    list_display = ["code", "name_en", "name_mr"]


@admin.register(Source)
class SourceAdmin(NoDelete, admin.ModelAdmin):
    list_display = ["name", "licence", "open_map_data", "from_cdsa"]

    def get_readonly_fields(self, request, obj=None):
        return ["open_map_data"] if obj else []


@admin.register(Sign)
class SignAdmin(NoDelete, admin.ModelAdmin):
    list_display = ["uid", "name", "city", "added_by", "added_at"]
    search_fields = ["uid", "name"]
    fields = ["uid", "name"]
    readonly_fields = ["uid"]

    def has_add_permission(self, request):
        return False
