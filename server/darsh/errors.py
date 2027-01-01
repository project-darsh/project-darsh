"""Every error reaches the browser as {"message": "...", "fields": {...}}, in plain words."""

from rest_framework import exceptions, status
from rest_framework.response import Response
from rest_framework.views import exception_handler


class Conflict(exceptions.APIException):
    """The request made sense, but things have moved on since the page was loaded."""

    status_code = status.HTTP_409_CONFLICT
    default_detail = "This has changed since you opened it. Load the page again."


def handler(exc, context) -> Response | None:
    response = exception_handler(exc, context)
    if response is None:
        return None
    fields = {}
    if isinstance(exc, exceptions.ValidationError) and isinstance(response.data, dict):
        fields = {k: str(v[0] if isinstance(v, list) else v) for k, v in response.data.items()}
        message = fields.pop("non_field_errors", "") or "Some details need another look."
    elif isinstance(exc, exceptions.ValidationError):
        message = str(response.data[0])
    elif isinstance(exc, exceptions.Throttled):
        message = f"Too many tries. Wait {exc.wait or 60:.0f} seconds, then try again."
    else:
        message = str(response.data.get("detail", "Something went wrong."))
    response.data = {"message": message, "fields": fields}
    return response
