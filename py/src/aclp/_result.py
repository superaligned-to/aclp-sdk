import copy
from typing import Generic, TypeGuard, TypeVar

from aclp._errors import JsonError
from aclp._json import check_bounds
from aclp._schema import compile_local
from aclp.events import JsonSchema

T_co = TypeVar("T_co", covariant=True)


class ResultSchema(Generic[T_co]):
    __module__ = "aclp"

    __slots__ = ("_schema", "_validator")

    def __init__(self, schema: JsonSchema) -> None:
        self._schema = copy.deepcopy(schema)
        self._validator = compile_local(self._schema)

    @property
    def schema(self) -> JsonSchema:
        return copy.deepcopy(self._schema)

    def validate(self, val: object) -> TypeGuard[T_co]:
        try:
            check_bounds(val)
        except (JsonError, UnicodeError):
            return False

        return bool(self._validator.is_valid(val))
