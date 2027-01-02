"""Sets up a made-up town and one account for each role, to try Darsh without real data."""

import os
import secrets

from django.contrib.gis.geos import Polygon
from django.core.management.base import BaseCommand

from people.models import Role, User
from register.models import City, Source


class Command(BaseCommand):
    help = __doc__

    def add_arguments(self, parser):
        parser.add_argument("--password", help="Use this password for all three accounts. The default is a random one.")

    def handle(self, *args, **options):
        # In the open sea, so that nobody takes it for a real place.
        bounds = Polygon.from_bbox((72.4, 16.9, 72.6, 17.1))
        bounds.srid = 4326
        City.objects.get_or_create(
            code="TST", defaults={"name_en": "Test town", "name_mr": "चाचणी नगर", "srid": 32643, "bounds": bounds}
        )
        Source.objects.get_or_create(
            name="Made-up survey",
            defaults={"publisher": "Darsh", "licence": "Made for testing", "credit": "Made-up data"},
        )
        given = options["password"] or os.environ.get("DARSH_SAMPLE_PASSWORD")
        password = given or secrets.token_urlsafe(12)
        for role in Role:
            email = f"{role.value}@example.org"
            user = User.objects.filter(email=email).first() or User(email=email, name=f"Test {role.label.lower()}")
            user.role = role
            user.set_password(password)
            user.save()
            # A given password is known already, and should not end up in a log.
            self.stdout.write(f"{email}  {'(the password you gave)' if given else password}")
