from django.contrib.auth import authenticate, login, logout
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from .models import User, log


class PersonSerializer(serializers.ModelSerializer):
    can_edit = serializers.BooleanField(read_only=True)
    can_approve = serializers.BooleanField(read_only=True)

    class Meta:
        model = User
        fields = ["id", "name", "email", "role", "can_edit", "can_approve"]


class SessionSerializer(serializers.Serializer):
    user = PersonSerializer(allow_null=True)


class SignInSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(trim_whitespace=False)


class SignInThrottle(SimpleRateThrottle):
    """Slows down guessing of one person's password."""

    scope = "sign-in"
    rate = "10/min"

    def get_cache_key(self, request, view):
        if request.method != "POST":
            return None
        email = str(request.data.get("email", "")).strip().lower()[:254]
        return self.cache_format % {
            "scope": self.scope,
            "ident": f"{self.get_ident(request)}-{email}".encode().hex()[:180],
        }


class AddressThrottle(SignInThrottle):
    """Slows down guessing across many accounts from one address."""

    scope = "sign-in-address"
    rate = "60/min"

    def get_cache_key(self, request, view):
        if request.method != "POST":
            return None
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


# DRF skips the CSRF check for people who are not signed in yet, so sign-in asks for it itself.
@method_decorator(csrf_protect, name="dispatch")
@method_decorator(ensure_csrf_cookie, name="dispatch")
class SessionView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [SignInThrottle, AddressThrottle]

    @extend_schema(responses=SessionSerializer)
    def get(self, request):
        user = request.user if request.user.is_authenticated else None
        return Response({"user": PersonSerializer(user).data if user else None})

    @extend_schema(request=SignInSerializer, responses=SessionSerializer)
    def post(self, request):
        data = SignInSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        email = data.validated_data["email"].lower()
        user = authenticate(request, username=email, password=data.validated_data["password"])
        if user is None:
            raise ValidationError(
                {"non_field_errors": ["The email or password is not right. Check both, or ask an admin for help."]}
            )
        login(request, user)
        log(user, "signed in", user.email)
        return Response({"user": PersonSerializer(user).data})

    @extend_schema(responses={204: None})
    def delete(self, request):
        logout(request)
        return Response(status=status.HTTP_204_NO_CONTENT)
