from django.contrib import admin

from people.models import log

from .models import Canvas


@admin.register(Canvas)
class CanvasAdmin(admin.ModelAdmin):
    """Shows the canvases that were removed, so that an admin can bring one back."""

    list_display = ["name", "uid", "project", "saved_by", "saved_at", "removed_at"]
    list_select_related = ["project", "saved_by"]
    list_display_links = None
    search_fields = ["name", "uid", "project__name"]
    actions = ["bring_back"]

    def get_queryset(self, request):
        return super().get_queryset(request).exclude(removed_at=None)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return obj is None

    def has_delete_permission(self, request, obj=None):
        return False

    @admin.action(description="Bring back the chosen canvases")
    def bring_back(self, request, canvases):
        for canvas in canvases:
            log(request.user, "brought back canvas", canvas)
        canvases.update(removed_at=None)
