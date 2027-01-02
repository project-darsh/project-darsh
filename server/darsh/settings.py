"""Settings. Everything that differs between copies (developer, test, live) comes from the environment."""

import os
from pathlib import Path

import dj_database_url
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
DEBUG = os.environ.get("DARSH_DEBUG") == "1"

SECRET_KEY = os.environ.get("DARSH_SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG:
        raise ImproperlyConfigured("Set DARSH_SECRET_KEY, or DARSH_DEBUG=1 on a developer's computer.")
    SECRET_KEY = "only-for-a-developers-computer"  # noqa: S105


def _list(name: str, default: str = "") -> list[str]:
    return [v.strip() for v in os.environ.get(name, default).split(",") if v.strip()]


ALLOWED_HOSTS = _list("DARSH_HOSTS", "localhost,127.0.0.1" if DEBUG else "")
CSRF_TRUSTED_ORIGINS = _list("DARSH_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173" if DEBUG else "")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.gis",
    "django.contrib.postgres",
    "rest_framework",
    "drf_spectacular",
    "procrastinate.contrib.django",
    "people",
    "register",
    "imports",
    "library",
    "maps",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "darsh.urls"
WSGI_APPLICATION = "darsh.wsgi.application"
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ]
        },
    }
]

# Any PostgreSQL with PostGIS works: a container, a server or a hosted one.
DATABASES = {
    "default": dj_database_url.parse(
        os.environ.get("DATABASE_URL", "postgres://darsh:darsh@localhost:5432/darsh"),
        engine="django.contrib.gis.db.backends.postgis",
        conn_max_age=60,
    )
}
# Hosted databases may publish the "public" schema on the web. Naming another one here keeps the tables out of it.
if os.environ.get("DARSH_DB_SCHEMA"):
    DATABASES["default"].setdefault("OPTIONS", {})["options"] = (
        f"-c search_path={os.environ['DARSH_DB_SCHEMA']},extensions,public"
    )
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Kept in the database so that all web processes share the count of failed sign-ins.
CACHES = {"default": {"BACKEND": "django.core.cache.backends.db.DatabaseCache", "LOCATION": "darsh_cache"}}

AUTH_USER_MODEL = "people.User"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 12}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
SESSION_COOKIE_AGE = 60 * 60 * 24 * 7
# DARSH_INSECURE=1 is for trying the containers on one computer, where there is no HTTPS.
if not DEBUG and os.environ.get("DARSH_INSECURE") != "1":
    SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = True
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_HSTS_SECONDS = 60 * 60 * 24 * 30

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PAGINATION_CLASS": "darsh.paging.Pages",
    "PAGE_SIZE": 50,
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "EXCEPTION_HANDLER": "darsh.errors.handler",
    "NUM_PROXIES": int(os.environ.get("DARSH_PROXIES", "0")),
}
SPECTACULAR_SETTINGS = {
    "TITLE": "Darsh",
    "VERSION": "1",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    "ENUM_NAME_OVERRIDES": {
        "LayerEnum": "register.models.Layer",
        "HoldsEnum": "imports.models.HOLDS",
        "RoleEnum": "people.models.Role",
        "ImportStatusEnum": "imports.models.Status",
        "ProofStatusEnum": "maps.models.Proof.Status",
        "ChangeKindEnum": "imports.models.Kind",
    },
}

LANGUAGE_CODE = "en-gb"
TIME_ZONE = "Asia/Kolkata"
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "static"
MEDIA_ROOT = Path(os.environ.get("DARSH_FILES", BASE_DIR / "media"))

# Largest GIS file, in bytes, both as uploaded and after opening a ZIP.
IMPORT_MAX_BYTES = 50 * 1024 * 1024
IMPORT_MAX_UNZIPPED = 200 * 1024 * 1024
IMPORT_MAX_ROWS = 100_000

# The print export is the same code as the editor, so it runs in Node.
NODE = os.environ.get("DARSH_NODE", "node")
_PRINT = Path(os.environ.get("DARSH_PRINT", BASE_DIR.parent / "packages" / "print"))
PRINT_JOB = _PRINT / "src" / "export.ts"
LANGUAGE_LIST = _PRINT.parent / "engine" / "src" / "languages.json"
PRINT_SECONDS = 180
PROOFS_KEPT = 10  # for each canvas

# A pack can come as many single files.
DATA_UPLOAD_MAX_NUMBER_FILES = 300

# A map frame is filled while print files are being made, so that nobody waits for someone else's job.
PROCRASTINATE_WORKER_DEFAULTS = {"concurrency": 4}
