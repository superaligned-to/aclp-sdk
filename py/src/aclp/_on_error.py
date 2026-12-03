from typing import Literal, TypeAlias

OnError: TypeAlias = Literal["allow", "deny"]

FAIL_CLOSED_METHODS: tuple[str, ...] = ("tool.requested", "permission.requested")


def on_error_for(method: str, configured: OnError | None = None) -> OnError:
    if configured is not None:
        return configured

    return "deny" if method in FAIL_CLOSED_METHODS else "allow"
