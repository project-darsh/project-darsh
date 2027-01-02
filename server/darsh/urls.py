from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView
from rest_framework.permissions import AllowAny
from rest_framework.routers import SimpleRouter

from imports.api import DifferenceViewSet, ImportViewSet
from library.api import FontViewSet, PackViewSet, PartsView, PictureView, StyleViewSet
from maps.api import CanvasViewSet, MapDataView, ProjectViewSet
from people.api import SessionView
from register.api import CityViewSet, LocationTypeViewSet, PlaceViewSet, SignViewSet, SourceViewSet
from register.changes import NameChangeViewSet

router = SimpleRouter(trailing_slash=False)
router.register("cities", CityViewSet)
router.register("location-types", LocationTypeViewSet)
router.register("sources", SourceViewSet)
router.register("places", PlaceViewSet)
router.register("signs", SignViewSet)
router.register("imports", ImportViewSet)
router.register(r"imports/(?P<import_id>\d+)/differences", DifferenceViewSet, basename="difference")
router.register("projects", ProjectViewSet)
router.register("canvases", CanvasViewSet)
router.register("styles", StyleViewSet)
router.register("packs", PackViewSet)
router.register("name-changes", NameChangeViewSet)
router.register("fonts", FontViewSet)

admin.site.site_header = admin.site.site_title = "Darsh lists"

urlpatterns = [
    path("api/session", SessionView.as_view()),
    path("api/schema", SpectacularAPIView.as_view(permission_classes=[AllowAny])),
    path("api/map-data", MapDataView.as_view()),
    path("api/library-parts", PartsView.as_view()),
    path("api/pictures/<int:pk>", PictureView.as_view()),
    path("api/", include(router.urls)),
    # The designed admin screens come in step 8 and will use /admin.
    path("django-admin/", admin.site.urls),
]
