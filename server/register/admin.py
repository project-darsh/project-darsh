from django.contrib.gis import admin

from .models import City, CityName, LocationType, Sign, Source, TypeName, Word, WordText


class NoDelete:
    def has_delete_permission(self, request, obj=None):
        return False


class NameInline(admin.TabularInline):
    """Changing a name here takes its approval away, because nobody else has seen the new one."""

    extra = 0
    fields = ["language", "text", "approved_at"]
    readonly_fields = ["approved_at"]


class CityNameInline(NameInline):
    model = CityName


class TypeNameInline(NameInline):
    model = TypeName


class WordTextInline(NameInline):
    model = WordText


class NamedAdmin(NoDelete, admin.ModelAdmin):
    def save_formset(self, request, form, formset, change):
        for row in formset.forms:
            if "text" in row.changed_data or "language" in row.changed_data:
                row.instance.approved_by = row.instance.approved_at = None
        super().save_formset(request, form, formset, change)


@admin.register(City)
class CityAdmin(NamedAdmin):
    # Cities are added in the web app, at /data/cities/new. Django's map picker loads scripts from other websites.
    list_display = ["code", "label", "languages"]
    fields = ["code", "languages", "srid"]
    inlines = [CityNameInline]
    readonly_fields = ["code", "srid"]

    def has_add_permission(self, request):
        return False


@admin.register(LocationType)
class LocationTypeAdmin(NamedAdmin):
    list_display = ["code", "label"]
    inlines = [TypeNameInline]


@admin.register(Word)
class WordAdmin(NamedAdmin):
    list_display = ["code", "label", "note"]
    readonly_fields = ["code"]
    inlines = [WordTextInline]

    def has_add_permission(self, request):
        return False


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
