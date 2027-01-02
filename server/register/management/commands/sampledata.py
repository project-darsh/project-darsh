"""Sets up a made-up town and one account for each role, to try Darsh without real data."""

import secrets

from django.contrib.gis.geos import Polygon
from django.core.management.base import BaseCommand

from people.models import Role, User
from register.models import City, CityName, Source


class Command(BaseCommand):
    help = __doc__

    def add_arguments(self, parser):
        parser.add_argument("--password", help="Use this password for all three accounts. The default is a random one.")

    def handle(self, *args, **options):
        # In the open sea, so that nobody takes it for a real place.
        bounds = Polygon.from_bbox((72.4, 16.9, 72.6, 17.1))
        bounds.srid = 4326
        city, _ = City.objects.get_or_create(code="TST", defaults={"srid": 32643, "bounds": bounds})
        for language, text in (("en", "Test town"), ("mr", "चाचणी नगर")):
            CityName.objects.get_or_create(city=city, language=language, defaults={"text": text})
        Source.objects.get_or_create(
            name="Made-up survey",
            defaults={"publisher": "Darsh", "licence": "Made for testing", "credit": "Made-up data"},
        )
        password = options["password"] or secrets.token_urlsafe(12)
        for role in Role:
            email = f"{role.value}@example.org"
            user = User.objects.filter(email=email).first() or User(email=email, name=f"Test {role.label.lower()}")
            user.role = role
            user.set_password(password)
            user.save()
            self.stdout.write(f"{email}  {password}")
