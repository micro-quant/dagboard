"""The exceptions raised while a brick is described."""


class UnknownAnnotation(Exception):
    """A type hint that has no data type on the wire."""

    def __init__(self, annotation: object):
        super().__init__(f"Unknown annotation: {annotation}")


class InconsistentDataType(Exception):
    """A value that doesn't fit the data type it should have."""

    def __init__(self, value: object, data_type: object):
        super().__init__(f"{type(value)}, {data_type}")
