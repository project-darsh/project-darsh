from rest_framework.permissions import SAFE_METHODS, BasePermission

from .models import Role


class EditorsWrite(BasePermission):
    """Everyone signed in may read. Only editors and admins may change things."""

    message = "Only an editor or an admin can do this."

    def has_permission(self, request, view):
        return bool(request.user.is_authenticated and (request.method in SAFE_METHODS or request.user.can_edit))


class ApproversOnly(BasePermission):
    message = "Only an approver or an admin can do this."

    def has_permission(self, request, view):
        return bool(request.user.is_authenticated and request.user.can_approve)


class AdminsWrite(BasePermission):
    """Everyone signed in may read. Only admins may change things."""

    message = "Only an admin can do this."

    def has_permission(self, request, view):
        return bool(
            request.user.is_authenticated and (request.method in SAFE_METHODS or request.user.role == Role.ADMIN)
        )
