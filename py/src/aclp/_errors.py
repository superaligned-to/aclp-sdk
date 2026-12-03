from collections.abc import Sequence


class AclpError(Exception):
    __module__ = "aclp"


class JsonError(AclpError, ValueError):
    __module__ = "aclp"


class SchemaError(AclpError, ValueError):
    __module__ = "aclp"


class ConfigError(AclpError, ValueError):
    __module__ = "aclp"


class ClientError(AclpError):
    __module__ = "aclp"


class CapacityError(ClientError):
    __module__ = "aclp"


class InvalidParamsError(ClientError):
    __module__ = "aclp"

    def __init__(self, method: str) -> None:
        super().__init__(f"invalid ACLP parameters for {method}")
        self.method = method


class NotConsentedError(ClientError):
    __module__ = "aclp"

    def __init__(self, method: str) -> None:
        super().__init__(f"ACLP method {method} is not consented")
        self.method = method


class ClosedError(ClientError):
    __module__ = "aclp"


class AuthorizationError(ClientError):
    __module__ = "aclp"


class DeadlineError(ClientError):
    __module__ = "aclp"


class TransportError(ClientError):
    __module__ = "aclp"


class StatusError(ClientError):
    __module__ = "aclp"

    def __init__(self, status: int) -> None:
        super().__init__(f"ACLP call was not accepted (HTTP {status})")
        self.status = status


class InvalidResponseError(ClientError):
    __module__ = "aclp"


class RpcError(ClientError):
    __module__ = "aclp"

    def __init__(self, code: int, message: str) -> None:
        super().__init__(f"ACLP callback failed with JSON-RPC error {code}")
        self.code = code
        self.message = message


class InvalidResultError(ClientError):
    __module__ = "aclp"


class DiscoveryError(ClientError):
    __module__ = "aclp"


class FlushError(ExceptionGroup[ClientError], AclpError):
    __module__ = "aclp"

    def __new__(cls, failures: Sequence[ClientError]) -> "FlushError":
        return super().__new__(cls, "ACLP notification delivery failed", list(failures))

    def __init__(self, failures: Sequence[ClientError]) -> None:
        super().__init__("ACLP notification delivery failed", list(failures))

    def derive(self, excs: Sequence[ClientError]) -> "FlushError":
        return FlushError(excs)


class CallbackError(AclpError):
    __module__ = "aclp"

    def __init__(self, method: str, reason: str) -> None:
        super().__init__(f"ACLP callback for {method} {reason}")
        self.method = method
