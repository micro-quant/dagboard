import collections
import datetime
import enum
import math
import sys
import unittest
from unittest import mock

import numpy
import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb
from google.protobuf import any_pb2

import bridge_core.encoder as encoder

any_pb2.Any


def utc_times(values, **kwargs):
    """A DatetimeIndex in UTC and nanoseconds, the unit the wire's times arrive in: pandas 2 gives
    times from text or datetimes nanoseconds, and pandas 3 microseconds."""
    return pandas.DatetimeIndex(values, tz="UTC", **kwargs).as_unit("ns")


def take_apart(value):
    """Unlinks a value nested as {"k": [inner, ...]} a level at a time, so that freeing it never
    recurses. Pyodide can't free a value nested a few thousand levels deep in one go: CPython's
    guard against deep deallocation doesn't engage there, so the WebAssembly stack overflows, which
    stops the runtime. An error that names the value keeps it in a reference cycle, so the garbage
    collector would free it later, during whichever test happens to be running."""
    while isinstance(value, dict):
        items = value.pop("k")
        value = items[0]
        items.clear()


class Assertions:
    def assertEqualNarrays(self, x, y):
        numpy.testing.assert_array_equal(x, y)

    def assertEqualSeries(self, x, y):
        pandas.testing.assert_series_equal(x, y)

    def assertEqualDataFrames(self, x, y):
        pandas.testing.assert_frame_equal(x, y)


class Testing(unittest.TestCase, Assertions):

    def test_multimap_constructors(self):
        mm1 = wtpb.MultiMap(ints={"items": [{"name": "x", "value": 1}]})
        mm2 = wtpb.MultiMap(
            ints=wtpb.NamedIntArray(
                items=[wtpb.NamedIntArray.NamedInt(name="x", value=1)]
            )
        )
        self.assertEqual(mm1, mm2)

    def test_tsobj_scalar_type(self):
        def chk(expect, x):
            self.assertEqual(encoder.tsobj_scalar_type(x), expect)

        chk(None, None)
        chk(tspb.ScalarType.UNKNOWN, wtpb.Scalar())
        chk(tspb.ScalarType.UNKNOWN, wtpb.Array())
        chk(tspb.ScalarType.UNKNOWN, wtpb.MultiMap())
        chk(tspb.ScalarType.FLOAT, wtpb.Scalar(float=1.1))
        chk(tspb.ScalarType.STRING, wtpb.Scalar(string="hi"))
        chk(tspb.ScalarType.STRING, wtpb.Array(strings={"items": ["hi", "ho"]}))
        chk(
            tspb.ScalarType.INT,
            wtpb.MultiMap(ints={"items": [{"name": "x", "value": 1}]}),
        )

    def test_infer_scalar_type(self):
        def chk(expect, x):
            self.assertEqual(encoder.infer_scalar_type(x), expect)

        chk(None, None)
        chk(None, object())
        chk(tspb.ScalarType.INT, 1)
        chk(tspb.ScalarType.STRING, "hi")
        chk(tspb.ScalarType.FLOAT, 1.1)

    def test_infer_array_type(self):
        def chk(expect, x):
            self.assertEqual(encoder.infer_array_type(x), expect)

        chk(None, None)
        chk(None, object())
        chk(None, dict())
        chk(tspb.ScalarType.INT, [1])
        chk(tspb.ScalarType.STRING, ["hi"])
        chk(tspb.ScalarType.FLOAT, [1.1])
        chk(None, [object()])
        chk(None, [])

    def test_infer_map_type(self):
        def chk(expect, x):
            self.assertEqual(encoder.infer_map_type(x), expect)

        chk(None, None)
        chk(None, object())
        chk(None, dict())
        chk(None, {"a": object()})
        chk(tspb.ScalarType.INT, {"a": 1})
        chk(None, {1: "hi"})

    def test_encode_any(self):
        scalar_str = wtpb.Scalar(string="hi")
        scalar_str_bin = scalar_str.SerializeToString()
        print(scalar_str_bin)  # b'\x12\x02hi'
        scalar_str_any = any_pb2.Any(
            type_url="type.googleapis.com/mq.wire_types.Scalar", value=scalar_str_bin
        )
        scalar_str_any_bin = scalar_str_any.SerializeToString()
        print(scalar_str_any_bin)  # b'\x12\x02hi'

    def test_encode(self):
        def chk(expectv, expectdt, x):
            value, dt = encoder.obj_to_value(x)
            if expectv is not None or x is None:
                self.assertEqual(expectv, value)
            if expectdt is not None:
                self.assertEqual(expectdt, dt)

        chk(
            wtpb.Value(
                scalar={
                    "bytes": wtpb.Any(
                        type_ref="type.googleapis.com/mq.wire_types.Scalar",
                        value=wtpb.Scalar(string="hi").SerializeToString(),
                    )
                }
            ),
            tspb.DataType(scalar=tspb.ScalarType.BYTES),
            b"\n(type.googleapis.com/mq.wire_types.Scalar\x12\x04\x12\x02hi",
        )
        any_hi = wtpb.Any(
            type_ref="type.googleapis.com/mq.wire_types.Scalar",
            value=wtpb.Scalar(string="hi").SerializeToString(),
        )
        chk(
            wtpb.Value(series={"values": {"bytes": {"items": [any_hi, any_hi]}}}),
            tspb.DataType(
                series={
                    "values": tspb.ScalarType.BYTES,
                    "container": tspb.SeriesContainerType.LIST,
                }
            ),
            [any_hi.SerializeToString(), any_hi.SerializeToString()],
        )
        chk(wtpb.Value(none={}), tspb.DataType(none={}), None)
        chk(
            wtpb.Value(scalar={"string": "hi"}),
            tspb.DataType(scalar=tspb.ScalarType.STRING),
            "hi",
        )
        chk(
            wtpb.Value(series={"values": {"ints": {"items": [1, 2, 3]}}}),
            tspb.DataType(
                series={
                    "values": tspb.ScalarType.INT,
                    "container": tspb.SeriesContainerType.LIST,
                }
            ),
            [1, 2, 3],
        )
        chk(
            wtpb.Value(series={"values": {"strings": {"items": ["a", "b", "c"]}}}),
            tspb.DataType(
                series={
                    "values": tspb.ScalarType.STRING,
                    "container": tspb.SeriesContainerType.LIST,
                }
            ),
            ["a", "b", "c"],
        )
        chk(
            None,
            tspb.DataType(
                series={"values": None, "container": tspb.SeriesContainerType.LIST}
            ),
            [],
        )
        chk(
            wtpb.Value(
                multimap={
                    "ints": {
                        "items": [
                            {"name": "a", "value": 1},
                            {"name": "b", "value": 2},
                            {"name": "c", "value": 3},
                        ]
                    }
                }
            ),
            tspb.DataType(
                multimap=tspb.MultiMapType(
                    values=tspb.ScalarType.INT, container=tspb.MultiMapContainerType.MAP
                )
            ),
            {"a": 1, "b": 2, "c": 3},
        )

    def test_encode_checks_declared_type(self):
        def scalar(st):
            return tspb.DataType(scalar=st)

        def multimap(st, ct=tspb.MultiMapContainerType.MAP):
            return tspb.DataType(multimap={"values": st, "container": ct})

        def ok(obj, expected):
            _, dt = encoder.obj_to_value(obj, expected)
            self.assertEqual(dt, expected)

        def rejected(obj, expected):
            with self.assertRaises(encoder.UnexpectedObjectType):
                encoder.obj_to_value(obj, expected)

        rejected("x", scalar(tspb.ScalarType.INT))
        rejected(410.2, scalar(tspb.ScalarType.STRING))
        rejected(True, scalar(tspb.ScalarType.FLOAT))
        rejected({"a": "x"}, multimap(tspb.ScalarType.FLOAT))
        # Optimistic: FLOAT and INT, or the timestamp flavours, match each other,
        # UNKNOWN matches anything, and None is any type's missing value
        ok(1, scalar(tspb.ScalarType.FLOAT))
        ok(1.5, scalar(tspb.ScalarType.INT))
        ok(pandas.Timestamp("2024-01-02"), scalar(tspb.ScalarType.DATETIME))
        ok(datetime.date(2024, 1, 2), scalar(tspb.ScalarType.TIMESTAMP))
        ok(None, scalar(tspb.ScalarType.INT))
        ok({"a": 1}, multimap(tspb.ScalarType.FLOAT))
        ok({"a": "x"}, tspb.DataType(multimap={}))
        ok(
            [("a", 1.0), ("a", 2.0)],
            multimap(tspb.ScalarType.FLOAT, tspb.MultiMapContainerType.MULTIMAP),
        )
        # One value where a collection is declared, or a collection where one value is, is
        # refused too, rather than sent as a value its output can't show
        dataframe = tspb.DataType(dataframe={})
        series = tspb.DataType(series={})
        rejected("x", dataframe)
        rejected(1.5, series)
        rejected("x", tspb.DataType(multimap={}))
        rejected([1.0, 2.0], scalar(tspb.ScalarType.FLOAT))
        rejected(pandas.DataFrame({"a": [1]}), scalar(tspb.ScalarType.INT))
        rejected({"a": 1}, scalar(tspb.ScalarType.STRING))
        # A Series where a DataFrame is declared, or the other way round, goes as before,
        # and so does None, or a type declared with no kind
        ok(pandas.Series([1.0]), dataframe)
        ok(pandas.DataFrame({"a": [1]}), series)
        ok(None, dataframe)
        ok(None, series)

    def test_declared_type_message(self):
        # The refusal names the output, and both types as the brick's code writes them
        def message(obj, dt_map, outputs=None):
            with self.assertRaises(encoder.UnexpectedObjectType) as raised:
                encoder.encode_results(obj if outputs is None else outputs, dt_map)
            return str(raised.exception)

        def one(dt):
            return {"": dt}

        int_dt = tspb.DataType(scalar=tspb.ScalarType.INT)
        int_list = tspb.DataType(series={"values": tspb.ScalarType.INT, "container": tspb.SeriesContainerType.LIST})
        self.assertEqual(
            message("hello", one(int_dt)), "Cannot send the result: the brick returns a str where it declares an int"
        )
        self.assertEqual(
            message("hello", one(tspb.DataType(dataframe={}))),
            "Cannot send the result: the brick returns a str where it declares a DataFrame",
        )
        self.assertEqual(
            message([1.0, 2.0], one(tspb.DataType(scalar=tspb.ScalarType.FLOAT))),
            "Cannot send the result: the brick returns a list of float where it declares a float",
        )
        self.assertEqual(
            message(["a"], one(int_list)),
            "Cannot send the result: the brick returns a list of str where it declares a list of int",
        )
        self.assertEqual(
            message({"a": "x"}, one(tspb.DataType(multimap={"values": tspb.ScalarType.FLOAT}))),
            "Cannot send the result: the brick returns a dict of str where it declares a dict of float",
        )
        self.assertEqual(
            message(None, {"n": int_dt, "s": tspb.DataType(series={})}, outputs={"n": 1, "s": 2}),
            "Cannot send output 's': the brick returns an int where it declares a Series",
        )

    def test_encode_int_as_declared_float(self):
        # `def handle(x: float = 2) -> float: return x * 21` returns the int 42, which goes as the
        # float the brick declares, since the client shows a result of its output's type only
        float_dt = tspb.DataType(scalar=tspb.ScalarType.FLOAT)
        for obj in (42, numpy.int64(42)):
            value, dt = encoder.obj_to_value(obj, float_dt)
            self.assertEqual(value.scalar.WhichOneof("union"), "float")
            self.assertEqual(value.scalar.float, 42.0)
            self.assertEqual(dt, float_dt)
        # Undeclared, or declared an int, an int stays one
        self.assertEqual(encoder.obj_to_value(42)[0].scalar.int, 42)
        int_dt = tspb.DataType(scalar=tspb.ScalarType.INT)
        self.assertEqual(encoder.obj_to_value(42, int_dt)[0].scalar.int, 42)

    def test_encode_timeseries_checks_declared_type(self):
        index = pandas.MultiIndex.from_product(
            [pandas.DatetimeIndex(["2024-01-02"], tz="UTC"), ["AAPL"], ["close"]]
        )
        expected = tspb.DataType(
            series=tspb.SeriesType(
                index=encoder.TS_INDEX_TYPES,
                values=tspb.ScalarType.FLOAT,
                container=tspb.SeriesContainerType.TIMESERIES,
            )
        )
        _, dt = encoder.obj_to_value(pandas.Series([1.5], index=index), expected)
        self.assertEqual(dt, expected)
        self.assertTrue(encoder.is_timeseries(encoder.TS_INDEX_TYPES))
        self.assertTrue(encoder.compatible_data_types(expected, expected))
        timeseries = tspb.SeriesType()
        timeseries.CopyFrom(expected.series)
        timeseries.index[2] = tspb.ScalarType.TIMESTAMP
        self.assertFalse(encoder.is_timeseries(timeseries.index))
        self.assertFalse(encoder.compatible_series(timeseries, expected.series))

    def test_encode_mixed_list(self):
        # A list has one element type, so it fails instead of sending an empty series
        for obj in ([1, "b", "c"], ("a", 1.5), [object()]):
            with self.assertRaises(encoder.CannotConvertObject):
                encoder.obj_to_value(obj)
        # A list of only None keeps each, masked, and an empty list sends no values. The mask is a
        # map, whose order protobuf doesn't keep (Pyodide's upb gave 1, 0)
        value, _ = encoder.obj_to_value([None, None])
        self.assertEqual(sorted(value.series.values.masked), [0, 1])
        value, _ = encoder.obj_to_value([])
        self.assertEqual(value, wtpb.Value(series={"values": {}}))

    def test_decode(self):
        def chk(expect, x):
            self.assertEqual(encoder.value_to_obj(x), expect)

        chk(None, None)
        chk("hi", wtpb.Value(scalar={"string": "hi"}))

    def test_timestamps(self):
        def chk(dt):
            encoded = encoder.encode_timestamp(dt)
            st = encoder.infer_scalar_type(dt)
            decoded = encoder.decode_timestamp(encoded, st)
            if hasattr(dt, "tzinfo") and dt.tzinfo is None:
                dt = pandas.Timestamp(dt).tz_localize("UTC")
                self.assertEqual(dt.timestamp(), pandas.Timestamp(decoded).timestamp())
            else:
                self.assertEqual(dt, decoded)

        chk(datetime.date.today())
        chk(pandas.Timestamp(datetime.date.today()))
        chk(datetime.datetime.now())
        chk(datetime.datetime.utcnow())
        chk(pandas.Timestamp.now())
        chk(pandas.Timestamp.utcnow())

    def test_timestamps_exact(self):
        Timestamp = wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp

        def chk(text, seconds, nanos):
            t = pandas.Timestamp(text)
            self.assertEqual(
                encoder.encode_timestamp(t), Timestamp(seconds=seconds, nanos=nanos)
            )
            ts = Timestamp(seconds=seconds, nanos=nanos)
            self.assertEqual(encoder.decode_timestamp(ts, tspb.ScalarType.TIMESTAMP), t)
            self.assertEqual(
                encoder.decode_timestamp(ts, tspb.ScalarType.DATETIME64), t
            )

        chk("2024-01-02T03:04:05.1Z", 1704164645, 100000000)
        chk("2024-01-02T03:04:05.123456Z", 1704164645, 123456000)
        chk("2024-01-02T03:04:05.123456789Z", 1704164645, 123456789)
        # protobuf counts seconds down and nanos up before 1970
        chk("1969-12-31T23:59:58.5Z", -2, 500000000)
        chk("1950-06-15T12:00:00Z", -616852800, 0)

    def test_timestamps_python_types(self):
        ts = encoder.encode_timestamp(
            pandas.Timestamp("1969-12-31T23:59:58.123456789Z")
        )
        self.assertEqual(
            encoder.decode_timestamp(ts, tspb.ScalarType.DATETIME),
            datetime.datetime(1969, 12, 31, 23, 59, 58, 123456, datetime.UTC),
        )
        self.assertEqual(
            encoder.decode_timestamp(ts, tspb.ScalarType.DATE),
            datetime.date(1969, 12, 31),
        )
        self.assertEqual(
            encoder.decode_timestamp(ts, tspb.ScalarType.EPOCH), -1.876543211
        )
        when = datetime.datetime(2024, 1, 2, 3, 4, 5, 123456, datetime.UTC)
        self.assertEqual(encoder.encode_timestamp(when).nanos, 123456000)
        self.assertEqual(
            encoder.encode_timestamp(when.replace(tzinfo=None)).nanos, 123456000
        )
        self.assertEqual(
            encoder.encode_timestamp(numpy.datetime64("1969-12-31T23:59:59.5")).seconds,
            -1,
        )

    def test_times_outside_nanoseconds(self):
        # Nanoseconds hold the years 1677 to 2262: a date of 1588 or 2300, as a scalar, a column
        # or an index level, goes and comes back, in microseconds, as a table of historical dates
        # that read_table gives in pandas 3's datetime64[us] does
        early = pandas.Timestamp("1588-08-08T12:34:56.789012Z")
        late = pandas.Timestamp("2300-01-01T00:00:00Z")
        times = pandas.DatetimeIndex([early, late, pandas.Timestamp("2024-01-02T00:00:00Z")]).as_unit("us")

        def round_trip(obj):
            vm = encoder.encode_results(obj, None)
            return encoder.value_map_to_obj_map(vm, None)[""]

        for scalar in (
            early,
            late,
            datetime.date(1588, 8, 8),
            datetime.datetime(2300, 1, 1, tzinfo=datetime.UTC),
        ):
            with self.subTest(scalar=scalar):
                expected = pandas.Timestamp(scalar)
                if expected.tzinfo is None:
                    expected = expected.tz_localize("UTC")
                self.assertEqual(round_trip(scalar), expected)

        frame = round_trip(pandas.DataFrame({"when": times, "v": [1, 2, 3]}))
        self.assertEqual(list(frame["when"]), list(times))
        self.assertEqual(str(frame["when"].dtype), "datetime64[us, UTC]")

        series = round_trip(pandas.Series([1.0, 2.0, 3.0], index=times))
        self.assertEqual(list(series.index), list(times))

        dates = round_trip(pandas.Series([datetime.date(1500, 1, 1), None]))
        self.assertEqual(dates[0], pandas.Timestamp("1500-01-01T00:00:00Z"))
        self.assertTrue(pandas.isna(dates[1]))

        # Times inside the years keep their nanoseconds
        inside = pandas.Series(pandas.DatetimeIndex(["2024-01-02T03:04:05.123456789Z"]))
        self.assertEqual(round_trip(inside)[0].nanosecond, 789)

    def test_datetime64_columns(self):
        """A datetime64 column, series, index or array is encoded from its ticks, to the
        Timestamps that encoding each element gives"""
        texts = [
            "1969-12-31 23:59:58.999999999",
            "2020-01-01 00:00:00.000000001",
            None,
            "2200-04-11 23:47:16",
        ]
        naive = pandas.DatetimeIndex(texts).as_unit("ns")
        times = [
            naive,
            naive.tz_localize("UTC"),
            # A fixed offset, as Pyodide has no time zone database unless tzdata loads
            naive.tz_localize(datetime.timezone(datetime.timedelta(hours=-5))),
            pandas.DatetimeIndex(["1950-06-15", None, "2024-01-02 03:04:05"]),
            pandas.DatetimeIndex(["1950-06-15 12:00:00.123"]).as_unit("ms"),
            pandas.DatetimeIndex(["1950-06-15 12:00:00.123456"]).as_unit("us"),
            pandas.DatetimeIndex(["1950-06-15 12:00:00"]).as_unit("s"),
            pandas.DatetimeIndex([]).as_unit("ns"),
        ]

        def per_element():
            # The elements one by one, as before
            return mock.patch("bridge_core.encoding.arrays.encode_datetime64", return_value=None)

        for index in times:
            for st in (tspb.ScalarType.DATETIME64, tspb.ScalarType.TIMESTAMP):
                arr = encoder.encode_array(index, st)
                with per_element():
                    expected = encoder.encode_array(list(index), st)
                self.assertEqual(arr, expected, index)
                self.assertEqual(arr.WhichOneof("union"), "timestamps")
            series = pandas.Series(index, name="t")
            df = pandas.DataFrame({"x": range(len(index)), "t": index})
            for obj in (series, df, pandas.Series(range(len(index)), index=index)):
                value, dt = encoder.obj_to_value(obj)
                with per_element():
                    self.assertEqual((value, dt), encoder.obj_to_value(obj))
        # Any seconds and nanos, as protobuf writes them
        rng = numpy.random.default_rng(3209)
        seconds = numpy.concatenate(
            [
                rng.integers(-(2**62), 2**62, 500),
                rng.integers(-(10**10), 10**10, 500),
                [0, 1, -1, 127, 128, -128, 2**63 - 1, -(2**63)],
            ]
        )
        nanos = rng.integers(0, 10**9, len(seconds))
        nanos[::3] = 0
        Timestamp = wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp
        items = wtpb.TimestampArray.FromString(
            encoder.timestamp_items_bytes(seconds, nanos)
        ).items
        self.assertEqual(
            list(items),
            [
                Timestamp(seconds=s, nanos=n)
                for s, n in zip(seconds.tolist(), nanos.tolist())
            ],
        )
        self.assertEqual(encoder.timestamp_items_bytes(seconds[:0], nanos[:0]), b"")
        # An array in days goes element by element
        days = numpy.array(["2024-01-02", "NaT"], dtype="datetime64[D]")
        self.assertIsNone(encoder.encode_datetime64(days))
        self.assertEqual(
            encoder.encode_array(days, tspb.ScalarType.DATETIME64).masked,
            {1: wtpb.Array.NULL},
        )
        # An ndarray's times, which its tolist() gives as integer nanoseconds
        arr = numpy.array(
            ["2024-01-02T03:04:05.5", "1969-12-31"], dtype="datetime64[ns]"
        )
        value, dt = encoder.obj_to_value(arr)
        self.assertEqual(
            list(value.series.values.timestamps.items),
            [
                encoder.encode_timestamp(pandas.Timestamp("2024-01-02T03:04:05.5")),
                encoder.encode_timestamp(pandas.Timestamp("1969-12-31")),
            ],
        )

    def test_ndarray_of_ints_is_int64(self):
        """An ndarray of ints arrives as int64, as the wire's ints are, in every host: numpy's
        default int is 32 bits in Pyodide, where a sum past 2^31 would wrap. A masked int keeps
        the array of objects with None."""
        plain = tspb.DataType(series={"container": tspb.SeriesContainerType.NDARRAY})
        big = numpy.array([[2_000_000_000, 2_000_000_000], [1, -3]], dtype=numpy.int64)
        value, dt = encoder.obj_to_value(big)
        for data_type in (dt, plain):
            with self.subTest(data_type=data_type):
                decoded = encoder.value_to_obj(value, data_type)
                self.assertEqual(decoded.dtype, numpy.int64)
                self.assertEqual(decoded.shape, (2, 2))
                self.assertEqual(int(decoded.sum()), 3_999_999_998)
                self.assertEqual((decoded * 3)[0].tolist(), [6_000_000_000, 6_000_000_000])
        # Whole floats where ints are declared
        ints = tspb.DataType(
            series={"values": tspb.ScalarType.INT, "container": tspb.SeriesContainerType.NDARRAY}
        )
        value, _ = encoder.obj_to_value(numpy.array([3e9, 1.0]), ints)
        self.assertEqual(encoder.value_to_obj(value, ints).dtype, numpy.int64)
        masked = wtpb.Value(
            series={"values": {"ints": {"items": [1, 0]}, "masked": {1: wtpb.Array.NULL}}}
        )
        self.assertEqual(encoder.value_to_obj(masked, plain).tolist(), [1, None])

    def test_ndarray_of_times(self):
        """An ndarray of times arrives as numpy times, naive in UTC, with NaT for a missing one
        and its shape, whether the input declares its type or is a plain ndarray"""
        plain = tspb.DataType(series={"container": tspb.SeriesContainerType.NDARRAY})
        times = numpy.array(["2024-01-01", "2024-01-03T12:00:00.5", "NaT"], dtype="datetime64[ns]")
        grid = numpy.array([["2024-01-01", "2024-01-02"], ["2024-01-03", "NaT"]], dtype="datetime64[s]")
        early = numpy.array(["1500-01-01"], dtype="datetime64[us]")
        for arr in (times, grid, early, times[:0]):
            value, dt = encoder.obj_to_value(arr)
            for data_type in (dt, plain):
                with self.subTest(arr=arr, data_type=data_type):
                    decoded = encoder.value_to_obj(value, data_type)
                    self.assertEqual(decoded.dtype.kind, "M")
                    self.assertEqual(decoded.shape, arr.shape)
                    numpy.testing.assert_array_equal(decoded, arr)
        value, _ = encoder.obj_to_value(times)
        decoded = encoder.value_to_obj(value, plain)
        self.assertEqual((decoded > numpy.datetime64("2024-01-02")).tolist(), [False, True, False])
        self.assertEqual((numpy.diff(decoded[:2]) / numpy.timedelta64(1, "ms")).tolist(), [216000500.0])
        # Days declared as dates still arrive as dates
        days = numpy.array(["2024-01-01"], dtype="datetime64[D]")
        value, dt = encoder.obj_to_value(days)
        self.assertEqual(encoder.value_to_obj(value, dt).tolist(), [datetime.date(2024, 1, 1)])

    def test_encode_decode(self):
        chk = self.encode_decode
        chk(None)
        chk(1)
        chk("hi")
        chk(1.1)
        chk(True)
        chk(
            wtpb.Any(
                type_ref="type.googleapis.com/mq.wire_types.Scalar",
                value=wtpb.Scalar(string="hi").SerializeToString(),
            )
        )
        chk([1, 2, 3])
        chk({"a": 1, "b": 2, "c": 3})
        chk([("a", 1), ("b", 2), ("c", 3)])

    def test_series(self):
        chk = self.encode_decode
        chk(numpy.array(None))
        chk(numpy.array([]))
        chk(numpy.array([1]))
        chk(numpy.array(["hi"]))
        chk(numpy.array([1, 2, 3]))
        chk(numpy.array([1, 2, 3, 4, 5, 6]).reshape(3, 2))
        chk(numpy.array(["a", "b", "c", "d", "e", "f"]).reshape(2, 3))
        chk(pandas.Series(None))
        chk(pandas.Series([]))
        chk(pandas.Series([1]))
        # The levels' type is unknown, so they arrive as strings: object in pandas 2, str in pandas 3
        chk(
            pandas.Series(
                [],
                index=pandas.MultiIndex.from_arrays(
                    [[], []], names=["timestamp", "id"]
                ),
                dtype=object,
            ),
            expected=pandas.Series(
                [],
                index=pandas.MultiIndex.from_arrays(
                    [pandas.Index([], dtype=str), pandas.Index([], dtype=str)],
                    names=["timestamp", "id"],
                ),
                dtype=object,
            ),
        )
        chk(
            pandas.Series(
                [],
                index=pandas.MultiIndex.from_arrays(
                    [
                        pandas.DatetimeIndex([], name="timestamp"),
                        pandas.Index(
                            [], dtype=str, name="id"
                        ),  # dtype will be an object b/c the way pandas stores this (historically they used numpy and str is not a numpy dtype)
                    ]
                ),
                dtype=object,
            ),
            # The wire's times are UTC, so a naive index arrives in UTC, in nanoseconds
            expected=pandas.Series(
                [],
                index=pandas.MultiIndex.from_arrays(
                    [
                        utc_times([], name="timestamp"),
                        pandas.Index([], dtype=str, name="id"),
                    ]
                ),
                dtype=object,
            ),
        )
        chk(pandas.Series(["hi"]))
        chk(pandas.Series([1, 2, 3]))
        index = pandas.MultiIndex.from_product(
            [["b", "a"], [1, 2, 3]], names=("letters", "ints")
        )
        series = pandas.Series([1, 2, 3, 4, 5, 6], index=index)
        chk(series)
        index = pandas.MultiIndex.from_product(
            [
                [datetime.date(2023, 1, 1), datetime.date(2023, 1, 2)],
                ["IBM"],
                ["open", "high", "low", "close"],
            ],
            names=["date", "symbol", "field"],
        )
        print("\n=============================")
        print(sys.version)
        print(index.levels[0])
        print(index.levels[1])
        print(index.levels[2])
        series = pandas.Series(reversed(range(8)), index=index)
        print("=============================")
        print(series.index.levels[0])
        print(series.index.levels[1])
        print(series.index.levels[2])
        chk(series)

    def test_timestamp_index(self):
        times = utc_times(["2024-01-02", "2024-01-03"], name="t")
        series = pandas.Series([1.5, 2.5], index=times)
        value, dt = encoder.obj_to_value(series)
        untyped = tspb.DataType(series=tspb.SeriesType())
        typed = tspb.DataType(
            series=tspb.SeriesType(
                index=[tspb.ScalarType.TIMESTAMP], values=tspb.ScalarType.FLOAT
            )
        )
        for data_type in (dt, untyped, typed):
            self.assertEqualSeries(encoder.value_to_obj(value, data_type), series)
        df = pandas.DataFrame({"close": [1.5, 2.5]}, index=times)
        value, _ = encoder.obj_to_value(df)
        decoded = encoder.value_to_obj(value, tspb.DataType(dataframe={}))
        self.assertEqualDataFrames(decoded, df)

    def test_timeseries(self):
        index = pandas.MultiIndex.from_product(
            [
                utc_times(["2024-01-02"]),
                ["AAPL", "MSFT"],
                ["close"],
            ]
        )
        series = pandas.Series([1.5, 2.5], index=index)
        value, _ = encoder.obj_to_value(series)
        dt = tspb.DataType(
            series=tspb.SeriesType(
                index=encoder.TS_INDEX_TYPES,
                values=tspb.ScalarType.FLOAT,
                container=tspb.SeriesContainerType.TIMESERIES,
            )
        )
        decoded = encoder.value_to_obj(value, dt)
        self.assertEqualSeries(decoded, series)
        self.assertEqual(str(decoded.index.levels[0].dtype), "datetime64[ns, UTC]")

    def test_series_and_array_of_unknown_type(self):
        """A series or an array whose values can't be typed fails, as a column does, rather
        than going with an index and no values"""
        from decimal import Decimal

        cases = [pandas.Series(pandas.to_timedelta([1, 2], unit="D")),
                 pandas.Series(pandas.period_range("2024-01", periods=2, freq="M")),
                 pandas.Series([Decimal("1.5")]), pandas.Series([1 + 2j]),
                 numpy.array([numpy.timedelta64(1, "D")]),
                 numpy.array([Decimal(1)], dtype=object)]
        for obj in cases:
            with self.subTest(obj=obj):
                with self.assertRaisesRegex(encoder.CannotConvertObject, r"of dtype"):
                    encoder.obj_to_value(obj)
        # Durations say how to send them
        for obj in (cases[0], cases[4], pandas.DataFrame({"days": cases[0]})):
            with self.assertRaisesRegex(encoder.CannotConvertObject, r"total_seconds"):
                encoder.obj_to_value(obj)

    def test_only_missing_values(self):
        """A series, list or array of only missing values keeps each in its place, as
        strings, as a dataframe column of them does, or as the type declared"""
        for obj in (pandas.Series([None, None], dtype=object), pandas.Series([pandas.NA, None], index=["a", "b"]),
                    [None, None], numpy.array([None, None], dtype=object)):
            with self.subTest(obj=obj):
                value, dt = encoder.obj_to_value(obj)
                decoded = encoder.value_to_obj(value, dt)
                self.assertEqual(list(decoded), [None, None])
                if isinstance(obj, pandas.Series):
                    self.assertEqual(list(decoded.index), list(obj.index))
        declared = tspb.DataType(series=tspb.SeriesType(values=tspb.ScalarType.INT,
                                                        container=tspb.SeriesContainerType.SERIES))
        value, dt = encoder.obj_to_value(pandas.Series([None, None], dtype=object), declared)
        self.assertEqual(encoder.value_to_obj(value, dt).dtype, "Int64")
        self.assertEqual(encoder.value_to_obj(value, dt).isna().tolist(), [True, True])
        declared = tspb.DataType(series=tspb.SeriesType(values=tspb.ScalarType.FLOAT,
                                                        container=tspb.SeriesContainerType.LIST))
        value, dt = encoder.obj_to_value([None, None], declared)
        self.assertEqual(encoder.value_to_obj(value, dt), [None, None])

    def test_dataframe(self):
        chk = self.encode_decode
        chk(pandas.DataFrame(None))
        chk(pandas.DataFrame([]))
        chk(pandas.DataFrame({"a":[]}))
        chk(pandas.DataFrame.from_dict({"int": [1, 2, 3], "letters": ["a", "b", "c"]}))

    def test_dataframe_numpy_scalar_classes(self):
        """Every numpy int and float class, not only the ones named int64 and the like:
        intc in Pyodide, where int32 is long, and longlong and longdouble on x86_64"""
        ints = [numpy.byte, numpy.ubyte, numpy.short, numpy.ushort, numpy.intc,
                numpy.uintc, numpy.long, numpy.ulong, numpy.longlong, numpy.ulonglong]
        floats = [numpy.half, numpy.single, numpy.double, numpy.longdouble]
        for cls in ints + floats:
            with self.subTest(cls=cls.__name__):
                frame = pandas.DataFrame({"b": numpy.arange(5).astype(cls)})
                self.assertIs(type(frame["b"].values[0]), cls)
                value, dt = encoder.obj_to_value(frame)
                expected = tspb.ScalarType.INT if cls in ints else tspb.ScalarType.FLOAT
                self.assertEqual(list(dt.dataframe.arrays), [expected])
                decoded = encoder.value_to_obj(value, dt)
                self.assertEqual(decoded["b"].tolist(), list(range(5)))
                self.assertEqual(encoder.obj_to_value(frame["b"].values[1])[0].scalar.WhichOneof("union"),
                                 "int" if cls in ints else "float")
        self.assertIsNone(encoder.get_scalar_type(numpy.timedelta64(1, "s")))

    def test_subclasses_of_str_and_int(self):
        """numpy's str_, which strings taken out of a numpy array are, and Enum members that
        are strs or ints go as their base class, alone, in a list and in a dict"""
        class Side(str, enum.Enum):
            BUY = "buy"

        class Level(enum.IntEnum):
            HIGH = 3

        first = numpy.unique(numpy.array(["b", "a"]))[0]
        self.assertIs(type(first), numpy.str_)
        for obj, expected in [(first, "a"), (Side.BUY, "buy"), (Level.HIGH, 3),
                              ([first, "b"], ["a", "b"]), ([Level.HIGH, 4], [3, 4]),
                              ({"side": Side.BUY}, {"side": "buy"})]:
            with self.subTest(obj=obj):
                value, dt = encoder.obj_to_value(obj)
                decoded = encoder.value_to_obj(value, dt)
                self.assertEqual(decoded, expected)
                self.assertEqual(repr(decoded), repr(expected))
        value, _ = encoder.obj_to_value(first, tspb.DataType(scalar=tspb.ScalarType.STRING))
        self.assertEqual(value.scalar.string, "a")

    def test_dataframe_column_of_unknown_type(self):
        """A column that can't be typed names itself and its dtype"""
        for values in ([1, "a"], numpy.arange(2).astype(complex),
                       pandas.to_timedelta([1, 2], unit="s")):
            with self.assertRaisesRegex(encoder.CannotConvertObject, r"column 'c' of dtype"):
                encoder.obj_to_value(pandas.DataFrame({"a": [1, 2], "c": values}))
        # A column of only missing values is a string column, as an empty one is
        value, dt = encoder.obj_to_value(pandas.DataFrame({"c": [None, None]}))
        self.assertEqual(list(dt.dataframe.arrays), [tspb.ScalarType.STRING])
        self.assertEqual(encoder.value_to_obj(value, dt)["c"].tolist(), [None, None])

    def test_index_of_periods_intervals_and_durations(self):
        """Periods go as their start times, so a monthly series stays a time series, and labels
        the wire has no type for, such as pd.cut's intervals and durations, as their text"""
        months = pandas.period_range("2024-01", periods=2, freq="M", name="month")
        frame = pandas.DataFrame({"v": [1.0, 2.0]}, index=months)
        decoded = self.round_trip(frame)
        self.assertEqual(list(decoded.index), list(utc_times(["2024-01-01", "2024-02-01"])))
        self.assertEqual(decoded.index.name, "month")
        self.assertEqual(decoded["v"].tolist(), [1.0, 2.0])

        data = pandas.DataFrame({"x": [1, 2, 3, 4, 5, 6], "y": [1.0, 2, 3, 4, 5, 6]})
        binned = data.groupby(pandas.cut(data.x, 3), observed=True)[["y"]].mean()
        decoded = self.round_trip(binned)
        self.assertEqual(list(decoded.index), ["(0.995, 2.667]", "(2.667, 4.333]", "(4.333, 6.0]"])
        self.assertEqual(decoded["y"].tolist(), [1.5, 3.5, 5.5])
        counts = self.round_trip(pandas.cut(pandas.Series([1, 2, 3, 4, 5, 6]), 3).value_counts())
        self.assertEqual(counts.tolist(), [2, 2, 2])

        durations = pandas.Series([1.0, 2.0], index=pandas.to_timedelta([1, 2], unit="h"))
        self.assertEqual(list(self.round_trip(durations).index), ["0 days 01:00:00", "0 days 02:00:00"])
        columns = pandas.DataFrame([[1.0, 2.0]], columns=pandas.interval_range(0, 2))
        self.assertEqual(list(self.round_trip(columns).columns), ["(0, 1]", "(1, 2]"])
        two_levels = pandas.Series([1.0, 2.0, 3.0, 4.0], index=pandas.MultiIndex.from_product([months, ["a", "b"]]))
        self.assertEqual(self.round_trip(two_levels).tolist(), [1.0, 2.0, 3.0, 4.0])
        for index in (pandas.PeriodIndex([], freq="M"), pandas.IntervalIndex.from_breaks([0]),
                      pandas.TimedeltaIndex([])):
            with self.subTest(index=index):
                self.assertEqual(len(self.round_trip(pandas.Series([], index=index, dtype=float))), 0)

    def round_trip(self, obj):
        value, dt = encoder.obj_to_value(obj)
        return encoder.value_to_obj(value, dt)

    def test_repeated_labels(self):
        """A single-level index keeps its repeated labels, as pd.concat gives"""
        chk = self.encode_decode
        chk(pandas.Series([1.0, 2.0, 3.0], index=["a", "a", "b"]))
        chk(pandas.concat([pandas.Series([1.0, 2.0]), pandas.Series([3.0, 4.0])]))
        chk(pandas.Series([1.0, 2.0], index=utc_times(["2024-01-02", "2024-01-02"])))
        frame = pandas.DataFrame({"x": [1.0, 2.0], "y": ["a", "b"]})
        chk(pandas.concat([frame, frame]))
        chk(pandas.DataFrame([[1.0, "a"], [2.0, "b"]], columns=["c", "c"]))
        value, _ = encoder.obj_to_value(pandas.Series([1.0, 2.0, 3.0], index=["a", "a", "b"]))
        self.assertEqual(value.series.index.dimensions[0].size, 3)

    def test_dataframe_columns_out_of_product_order(self):
        """A frame's columns of several levels go in the order of their product, so each
        column keeps its labels; a combination the frame lacks is a column of NaN"""
        frame = pandas.DataFrame({"k": ["x", "x", "y"], "a": [1.0, 2.0, 3.0], "b": [4.0, 5.0, 6.0]})
        grouped = frame.groupby("k").agg({"a": ["sum", "mean"], "b": ["mean", "sum"]})
        value, dt = encoder.obj_to_value(grouped)
        decoded = encoder.value_to_obj(value, dt)
        for column in grouped.columns:
            self.assertEqual(decoded[column].tolist(), grouped[column].tolist(), column)

        partial = frame.groupby("k").agg({"a": ["sum"], "b": ["mean"]})
        value, dt = encoder.obj_to_value(partial)
        self.assertEqual(len(value.dataframe.arrays), 4)
        decoded = encoder.value_to_obj(value, dt)
        self.assertEqual(decoded[("a", "sum")].tolist(), [3.0, 3.0])
        self.assertEqual(decoded[("b", "mean")].tolist(), [4.5, 6.0])
        self.assertTrue(decoded[("a", "mean")].isna().all())

        repeated = pandas.DataFrame([[1.0, 2.0]], columns=pandas.MultiIndex.from_tuples([("a", "x"), ("a", "x")]))
        with self.assertRaisesRegex(encoder.CannotConvertObject, "columns repeat"):
            encoder.obj_to_value(repeated)

    def test_dataframe_columns_keep_their_names(self):
        """A frame's columns keep their names, one level or several, as pivot gives them, so
        the next brick can stack or select by them, and UTC time labels stay UTC"""
        long = pandas.DataFrame(
            {
                "date": utc_times(["2024-01-01", "2024-01-01", "2024-01-02", "2024-01-02"]),
                "ticker": ["A", "B", "A", "B"],
                "open": [1.5, 2.5, 3.5, 4.5],
                "close": [1.0, 2.0, 3.0, 4.0],
            }
        )
        one = long.pivot(index="date", columns="ticker", values="close")
        two = long.pivot(index="date", columns="ticker", values=["open", "close"])
        dated = pandas.DataFrame([[1.0, 2.0]], columns=utc_times(["2024-01-01", "2024-01-02"]))
        for frame in (one, two, dated, one.rename_axis(columns="symbol")):
            with self.subTest(columns=frame.columns):
                self.assertEqualDataFrames(self.round_trip(frame), frame)
                # As an input declared a plain DataFrame gets it
                value, _ = encoder.obj_to_value(frame)
                plain = encoder.value_to_obj(value, tspb.DataType(dataframe={}))
                self.assertEqual(list(plain.columns.names), list(frame.columns.names))
        decoded = self.round_trip(two)
        self.assertEqual(decoded.xs("A", level="ticker", axis=1)["close"].tolist(), [1.0, 3.0])
        self.assertEqual(decoded.stack("ticker", future_stack=True).shape, (4, 2))

    def test_plain_inputs_keep_their_label_types(self):
        """An input declared a plain Series or DataFrame, which declares no index types, gets
        its int, float and bool labels as numbers and its text as text, as a typed one does"""
        plain_series = tspb.DataType(series={"container": tspb.SeriesContainerType.SERIES})
        plain_frame = tspb.DataType(dataframe={})
        text = str(pandas.Series([""]).dtype)
        for labels, dtype in (
            ([10, 20], "int64"),
            ([0.5, 1.5], "float64"),
            ([True, False], "bool"),
            (["a", "b"], text),
        ):
            index = pandas.Index(labels, name="k")
            series = pandas.Series([1.0, 2.0], index=index)
            frame = pandas.DataFrame({"x": [1.0, 2.0]}, index=index)
            for obj, plain in ((series, plain_series), (frame, plain_frame)):
                with self.subTest(labels=labels, kind=type(obj).__name__):
                    value, dt = encoder.obj_to_value(obj)
                    decoded = encoder.value_to_obj(value, plain)
                    self.assertEqual(str(decoded.index.dtype), dtype)
                    self.assertEqual(list(decoded.index), labels)
                    pandas.testing.assert_index_equal(
                        decoded.index, encoder.value_to_obj(value, dt).index
                    )
        value, _ = encoder.obj_to_value(pandas.Series([1.0, 2.0], index=[1, 10]))
        self.assertEqual(numpy.log10(encoder.value_to_obj(value, plain_series).index).tolist(), [0.0, 1.0])
        levels = pandas.MultiIndex.from_product([[2020, 2021], ["a", "b"]], names=["y", "k"])
        value, _ = encoder.obj_to_value(pandas.DataFrame({"x": [1.0, 2.0, 3.0, 4.0]}, index=levels))
        decoded = encoder.value_to_obj(value, plain_frame)
        self.assertEqual(str(decoded.index.levels[0].dtype), "int64")
        # Labels another type is declared for come as they were read, as values do: fractions
        # declared int stay floats, and text declared bool stays text
        declared = tspb.DataType(
            series={"container": tspb.SeriesContainerType.SERIES, "index": [tspb.ScalarType.INT]}
        )
        value, _ = encoder.obj_to_value(pandas.Series([1.0, 2.0], index=[0.5, 1.5]))
        self.assertEqual(list(encoder.value_to_obj(value, declared).index), [0.5, 1.5])
        declared.series.index[0] = tspb.ScalarType.BOOL
        value, _ = encoder.obj_to_value(pandas.Series([1.0, 2.0], index=["a", "b"]))
        self.assertEqual(list(encoder.value_to_obj(value, declared).index), ["a", "b"])

    def test_dataframe_rows_out_of_product_order(self):
        """A frame's rows of several levels go in the order of their product, so each row keeps
        its labels; a combination the frame lacks is a row of missing values"""
        frame = pandas.DataFrame(
            {"k": ["a", "a", "b", "b"], "t": ["y", "x", "x", "y"], "v": [1.0, 2.0, 3.0, 4.0]}
        ).set_index(["k", "t"])
        value, dt = encoder.obj_to_value(frame)
        self.assertEqual(list(value.dataframe.arrays[0].floats.items), [1.0, 2.0, 4.0, 3.0])
        decoded = encoder.value_to_obj(value, dt)
        self.assertEqual(decoded["v"].to_dict(), frame["v"].to_dict())

        ragged = pandas.DataFrame(
            {
                "date": ["d1", "d1", "d2"],
                "ticker": ["AAPL", "MSFT", "AAPL"],
                "close": [1.5, 2.5, 3.5],
                "volume": [10, 20, 30],
                "up": [True, False, True],
                "note": ["p", "q", "r"],
            }
        ).set_index(["date", "ticker"])
        value, dt = encoder.obj_to_value(ragged)
        arrays = value.dataframe.arrays
        self.assertTrue(all(len(getattr(a, a.WhichOneof("union")).items) == 4 for a in arrays))
        self.assertTrue(math.isnan(arrays[0].floats.items[3]))
        for array in arrays[1:]:
            self.assertEqual(dict(array.masked), {3: wtpb.Array.NULL})
        decoded = encoder.value_to_obj(value, dt)
        self.assertEqual(len(decoded), 4)
        self.assertEqual(decoded.loc[("d2", "AAPL"), "volume"], 30)
        self.assertTrue(pandas.isna(decoded.loc[("d2", "MSFT"), "note"]))

        repeated = pandas.DataFrame({"k": ["a", "a"], "t": ["x", "x"], "v": [1.0, 2.0]})
        with self.assertRaisesRegex(encoder.CannotConvertObject, r"\['k', 't'\]"):
            encoder.obj_to_value(repeated.set_index(["k", "t"]))

    def test_series_rows_out_of_product_order(self):
        """An int series whose index levels aren't a full product, as groupby on two keys gives,
        is missing the combinations it lacks and keeps its exact ints, as a frame's column does"""
        trades = pandas.DataFrame(
            {
                "sector": ["tech", "tech", "energy"],
                "year": [2023, 2024, 2024],
                "qty": [5, 7, 2**60 + 1],
                "win": [True, False, True],
            }
        )
        groups = trades.groupby(["sector", "year"])
        plain = tspb.DataType(series={"container": tspb.SeriesContainerType.SERIES})
        for series, dtype in (
            (groups["qty"].sum(), "Int64"),
            (groups.size(), "Int64"),
            (groups["win"].any(), "boolean"),
        ):
            with self.subTest(series=series.name, dtype=dtype):
                value, dt = encoder.obj_to_value(series)
                for data_type in (dt, plain):
                    decoded = encoder.value_to_obj(value, data_type)
                    self.assertEqual(str(decoded.dtype), dtype)
                    self.assertEqual(len(decoded), 4)
                    self.assertEqual(decoded.dropna().to_dict(), series.to_dict())
                    self.assertTrue(pandas.isna(decoded.loc[("energy", 2023)]))
        # Levels that are a full product keep their dtype
        full = pandas.Series([1, 2, 3, 4], index=pandas.MultiIndex.from_product([["a", "b"], [1, 2]]))
        value, dt = encoder.obj_to_value(full)
        self.assertEqual(str(encoder.value_to_obj(value, dt).dtype), "int64")

    def test_empty_columns_keep_their_types(self):
        """An empty column is sent as its type's array with no items, and decoded with its
        type's dtype, whether declared or not"""
        frame = pandas.DataFrame(
            {
                "i": pandas.Series([], dtype="int64"),
                "f": pandas.Series([], dtype="float64"),
                "b": pandas.Series([], dtype="bool"),
                "t": pandas.Series([], dtype="datetime64[ns, UTC]"),
                "s": pandas.Series([], dtype=pandas.Series([""]).dtype),
            }
        )
        value, dt = encoder.obj_to_value(frame)
        self.assertEqual(
            [a.WhichOneof("union") for a in value.dataframe.arrays],
            ["ints", "floats", "bools", "timestamps", "strings"],
        )
        # Text has the dtype pandas gives it, str in pandas 3 and object in 2, so .str works
        text = str(pandas.Series([""]).dtype)
        expected = {"i": "int64", "f": "float64", "b": "bool", "t": "datetime64[ns, UTC]", "s": text}
        for data_type in (dt, tspb.DataType(dataframe={})):
            decoded = encoder.value_to_obj(value, data_type)
            self.assertEqual({k: str(v) for k, v in decoded.dtypes.items()}, expected)
            self.assertEqual(decoded["s"].str.contains("x").tolist(), [])
        # A filter that keeps no rows of a text column, and an empty text series, as well
        names = pandas.DataFrame({"name": ["a", "b"], "x": [1.0, 2.0]})
        self.assertEqual(str(self.round_trip(names[names.x > 5])["name"].dtype), text)
        self.assertEqual(str(self.round_trip(pandas.Series(["a"]).iloc[:0]).dtype), text)
        # A declared type wins over an array with no field
        untyped = wtpb.Value(dataframe={"cols_index": {"dimensions": [{"values": {"strings": {"items": ["n"]}}, "size": 1}]}, "arrays": [{}]})
        declared = tspb.DataType(dataframe={"arrays": [tspb.ScalarType.INT]})
        self.assertEqual(str(encoder.value_to_obj(untyped, declared)["n"].dtype), "int64")

    def test_empty_utc_timeseries(self):
        """An empty series or dataframe indexed by times in a zone, alone or as a level, as a
        filter that leaves no rows gives, is sent with its index of times, as a naive one is,
        and decoded with a UTC DatetimeIndex"""
        times = pandas.DatetimeIndex(["2025-01-01", "2025-01-02"], name="timestamp")
        ids = pandas.Index(["a", "b"], name="id")

        def multi(t):
            return pandas.MultiIndex.from_product([t, ids])

        cases = {
            "series, (naive times, ids)": pandas.Series(1.0, index=multi(times)),
            "series, (UTC times, ids)": pandas.Series(1.0, index=multi(times.tz_localize("UTC"))),
            "series, UTC times": pandas.Series(1.0, index=times.tz_localize("UTC")),
            # A fixed offset, as Pyodide has no time zone database unless tzdata loads
            "series, UTC+1 times": pandas.Series(1.0, index=times.tz_localize(datetime.timezone(datetime.timedelta(hours=1)))),
            "dataframe, (UTC times, ids)": pandas.DataFrame({"x": 1.0}, index=multi(times.tz_localize("UTC"))),
            "dataframe, UTC times": pandas.DataFrame({"x": 1.0}, index=times.tz_localize("UTC")),
            "dataframe, UTC times column": pandas.DataFrame({"t": times.tz_localize("UTC"), "x": 1.0}),
        }
        for name, full in cases.items():
            with self.subTest(name):
                empty = full.iloc[:0]
                value, dt = encoder.obj_to_value(empty)
                kind = dt.WhichOneof("union")
                if kind == "series":
                    self.assertEqual(dt.series.index[0], tspb.ScalarType.DATETIME64)
                    self.assertEqual(value.series.index.dimensions[0].values.WhichOneof("union"), "timestamps")
                elif "column" not in name:
                    self.assertEqual(dt.dataframe.rows_index[0], tspb.ScalarType.DATETIME64)
                for data_type in (dt, None):
                    decoded = encoder.value_to_obj(value, data_type)
                    self.assertEqual(len(decoded), 0)
                    if "column" in name:
                        self.assertEqual(str(decoded["t"].dtype).split(",")[1], " UTC]")
                        continue
                    level = decoded.index.levels[0] if decoded.index.nlevels > 1 else decoded.index
                    self.assertIsInstance(level, pandas.DatetimeIndex)
                    # In nanoseconds, as a level of times arrives, not pandas 3's seconds
                    self.assertEqual(str(level.dtype), "datetime64[ns, UTC]")

        # So an empty table joins a full one by time, which needs the same dtype
        full = pandas.DataFrame({"y": [1.0, 2.0]}, index=utc_times(["2025-01-01", "2025-01-02"]))
        empty = cases["dataframe, UTC times"].iloc[:0]
        joined = pandas.merge_asof(
            self.round_trip(empty), self.round_trip(full), left_index=True, right_index=True
        )
        self.assertEqual(list(joined.columns), ["x", "y"])
        self.assertEqual(len(joined), 0)

    def test_bytes_decode(self):
        png = wtpb.Any(type_ref="image/png", value=b"\x89PNG")
        value = wtpb.Value(scalar={"bytes": png})
        dt = tspb.DataType(scalar=tspb.ScalarType.BYTES)
        self.assertEqual(encoder.value_to_obj(value, dt), png)
        self.assertEqual(encoder.value_to_obj(value), png)
        self.encode_decode(png.SerializeToString(), expected=png)
        self.encode_decode([png.SerializeToString()] * 2, expected=[png, png])

    def test_raw_file_bytes_fail_naming_bytes_to_any(self):
        # A file's own bytes aren't a serialized Any: the run fails naming the output and
        # how to send a file with its type, instead of protobuf's "Wire format was corrupt"
        png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
        bytes_dt = tspb.DataType(scalar=tspb.ScalarType.BYTES)
        with self.assertRaisesRegex(
            encoder.CannotConvertObject, r"^Cannot send the result: .*bytes_to_any"
        ):
            encoder.encode_results(png, {"": bytes_dt})
        with self.assertRaisesRegex(
            encoder.CannotConvertObject, r"^Cannot send output 'chart': .*bytes_to_any"
        ):
            encoder.encode_results({"chart": png}, {"chart": bytes_dt})
        for obj in ([png], {"logo": png}):
            with self.assertRaisesRegex(encoder.CannotConvertObject, "bytes_to_any"):
                encoder.obj_to_value(obj)

    def test_ordered_multimap(self):
        obj = collections.OrderedDict([("b", 2), ("a", 1)])
        value, dt = encoder.obj_to_value(obj)
        self.assertEqual(
            dt.multimap.container, tspb.MultiMapContainerType.ORDEREDMAP
        )
        self.assertEqual([x.name for x in value.multimap.ints.items], ["b", "a"])
        decoded = encoder.value_to_obj(value, dt)
        self.assertIsInstance(decoded, collections.OrderedDict)
        self.assertEqual(list(decoded.items()), [("b", 2), ("a", 1)])

    def test_bytes_multimap(self):
        png = wtpb.Any(type_ref="image/png", value=b"\x89PNG")
        expectv = wtpb.Value(
            multimap={"bytes": {"items": [{"name": "logo", "value": png}]}}
        )
        expectdt = tspb.DataType(
            multimap=tspb.MultiMapType(
                values=tspb.ScalarType.BYTES, container=tspb.MultiMapContainerType.MAP
            )
        )
        for obj in ({"logo": png}, {"logo": png.SerializeToString()}):
            value, dt = encoder.obj_to_value(obj)
            self.assertEqual(value, expectv)
            self.assertEqual(dt, expectdt)
            self.assertEqual(encoder.value_to_obj(value, dt), {"logo": png})

    def test_multimap_date_with_no_value(self):
        # The client sends a map's row whose date is left empty with no value: it is None,
        # whatever type of time is declared, and a date set to 1970-01-01 stays that date
        value = wtpb.Value(
            multimap={
                "timestamps": {
                    "items": [
                        {"name": "a", "value": {"seconds": 1704153600}},
                        {"name": "b"},
                        {"name": "c", "value": {}},
                    ]
                }
            }
        )
        utc = datetime.UTC
        for st, a, c in (
            (
                tspb.ScalarType.DATETIME,
                datetime.datetime(2024, 1, 2, tzinfo=utc),
                datetime.datetime(1970, 1, 1, tzinfo=utc),
            ),
            (tspb.ScalarType.DATE, datetime.date(2024, 1, 2), datetime.date(1970, 1, 1)),
            (
                tspb.ScalarType.TIMESTAMP,
                pandas.Timestamp("2024-01-02", tz="UTC"),
                pandas.Timestamp("1970-01-01", tz="UTC"),
            ),
        ):
            for ct, expected in (
                (tspb.MultiMapContainerType.MAP, {"a": a, "b": None, "c": c}),
                (tspb.MultiMapContainerType.MULTIMAP, {"a": [a], "b": [None], "c": [c]}),
                (tspb.MultiMapContainerType.ORDEREDMULTIMAP, [("a", a), ("b", None), ("c", c)]),
            ):
                dt = tspb.DataType(multimap={"values": st, "container": ct})
                self.assertEqual(encoder.value_to_obj(value, dt), expected)

    def test_multimap_missing_date_round_trip(self):
        # A missing date of a dict, as a brick gets from a map's row left empty, goes as a date
        # with no value, which reads back as None, so that a brick can pass on the dict it got
        utc = datetime.UTC
        for st, a in (
            (tspb.ScalarType.DATETIME, datetime.datetime(2024, 1, 2, tzinfo=utc)),
            (tspb.ScalarType.DATE, datetime.date(2024, 1, 2)),
            (tspb.ScalarType.TIMESTAMP, pandas.Timestamp("2024-01-02", tz="UTC")),
        ):
            for obj, has_value, expected in (
                ({"a": a, "b": None}, [True, False], {"a": a, "b": None}),
                ({"a": a, "b": pandas.NaT}, [True, False], {"a": a, "b": None}),
                ({"a": [a, None], "b": [None]}, [True, False, False], {"a": [a, None], "b": [None]}),
                ([("a", a), ("b", None)], [True, False], [("a", a), ("b", None)]),
            ):
                _, inferred = encoder.obj_to_value(obj)
                container = inferred.multimap.container
                typed = tspb.DataType(multimap={"values": st, "container": container})
                for declared in (None, typed):
                    value, dt = encoder.obj_to_value(obj, declared)
                    items = value.multimap.timestamps.items
                    self.assertEqual([x.HasField("value") for x in items], has_value)
                    self.assertEqual(encoder.value_to_obj(value, dt), expected)
        # A dict whose every date is missing has no type to send, as a dict of only None has none
        with self.assertRaisesRegex(encoder.CannotConvertObject, "only None"):
            encoder.obj_to_value({"a": None})

    def test_untyped_multimap_decode(self):
        # A brick annotated `m: dict` declares a multimap with no value type
        untyped = tspb.DataType(multimap={})
        for obj in ({"a": 1, "b": -2}, {"a": "x", "b": ""}, {"a": 1.5}):
            value, _ = encoder.obj_to_value(obj)
            self.assertEqual(encoder.value_to_obj(value, untyped), obj)

    def test_encode_results(self):
        def names(vmap):
            return [x.name for x in vmap.items]

        float_map = tspb.DataType(multimap={"values": tspb.ScalarType.FLOAT})
        # -> dict[str, float] returns the dict as its one output
        vmap = encoder.encode_results({"a": 1.5, "b": 2.5}, {"": float_map})
        self.assertEqual(names(vmap), [""])
        self.assertEqual(
            encoder.value_to_obj(vmap.items[0].value, float_map), {"a": 1.5, "b": 2.5}
        )
        ordered = collections.OrderedDict([("b", 1), ("a", 2)])
        vmap = encoder.encode_results(ordered, {"": tspb.DataType(multimap={})})
        self.assertEqual(names(vmap), [""])
        self.assertEqual(
            [x.name for x in vmap.items[0].value.multimap.ints.items], ["b", "a"]
        )
        # A TypedDict return names its outputs
        int_dt = tspb.DataType(scalar=tspb.ScalarType.INT)
        str_dt = tspb.DataType(scalar=tspb.ScalarType.STRING)
        vmap = encoder.encode_results({"n": 1, "s": "x"}, {"n": int_dt, "s": str_dt})
        self.assertEqual(names(vmap), ["n", "s"])
        # So does an unannotated return, as before
        self.assertEqual(
            names(encoder.encode_results({"n": 1, "s": "x"}, {})), ["n", "s"]
        )
        self.assertEqual(names(encoder.encode_results(1, {})), [""])

    def test_encode_error(self):
        """An exception is the wire's error with its message, or its type's name without one, and a wire Error is
        sent as it is"""
        error_dt = tspb.DataType(error=tspb.ErrorType())

        def error(obj):
            value, dt = encoder.encode_error(obj)
            self.assertEqual(dt, error_dt)
            return value.error

        self.assertEqual(error(ValueError("bad input")), wtpb.Error(code="INTERNAL", message="bad input"))
        self.assertEqual(error(KeyError("x")), wtpb.Error(code="INTERNAL", message="'x'"))
        self.assertEqual(error(KeyError()), wtpb.Error(code="INTERNAL", message="KeyError"))
        self.assertEqual(error(StopIteration()), wtpb.Error(code="INTERNAL", message="StopIteration"))
        self.assertEqual(error(ValueError("")), wtpb.Error(code="INTERNAL", message="ValueError"))

        class NoMessage(Exception):
            pass

        self.assertEqual(error(NoMessage()), wtpb.Error(code="INTERNAL", message="NoMessage"))
        wire = wtpb.Error(code="NOT_FOUND", message="")
        self.assertEqual(error(wire), wtpb.Error(code="NOT_FOUND", message=""))
        self.assertEqual(error(wtpb.Error(code="X", message="kept")), wtpb.Error(code="X", message="kept"))
        with self.assertRaises(encoder.CannotConvertObject):
            encoder.encode_error("not an error")

    def test_empty_dict(self):
        # An empty dict goes as an empty map, of the values declared or of strings, and the next
        # brick gets an empty dict rather than None
        float_map = tspb.DataType(multimap={"values": tspb.ScalarType.FLOAT})
        cases = [
            ({}, None, "strings", {}),
            ({}, tspb.DataType(multimap={}), "strings", {}),
            ({}, float_map, "floats", {}),
            (collections.OrderedDict(), None, "strings", collections.OrderedDict()),
        ]
        for obj, declared, field, expected in cases:
            value, dt = encoder.obj_to_value(obj, declared)
            self.assertEqual(value.multimap.WhichOneof("union"), field)
            self.assertGreater(value.ByteSize(), 0)
            decoded = encoder.value_to_obj(value, dt)
            self.assertEqual(decoded, expected)
            self.assertIs(type(decoded), type(expected))
            self.assertEqual(encoder.value_to_obj(value, tspb.DataType(multimap={})), {})
        # -> dict returning {} sends that empty map as its one output
        vmap = encoder.encode_results({}, {"": float_map})
        self.assertEqual(encoder.value_to_obj(vmap.items[0].value, float_map), {})

    def test_timestamp_multimap(self):
        obj = {"start": pandas.Timestamp("2024-01-02T03:04:05", tz="UTC")}
        value, dt = encoder.obj_to_value(obj)
        self.assertEqual(dt.multimap.values, tspb.ScalarType.TIMESTAMP)
        self.assertEqual(encoder.value_to_obj(value, dt), obj)

    def test_multimap_of_lists(self):
        obj = {"a": [1, 2], "b": [3]}
        value, dt = encoder.obj_to_value(obj)
        self.assertEqual(dt.multimap.container, tspb.MultiMapContainerType.MULTIMAP)
        self.assertEqual(
            [(x.name, x.value) for x in value.multimap.ints.items],
            [("a", 1), ("a", 2), ("b", 3)],
        )
        self.assertEqual(encoder.value_to_obj(value, dt), obj)

    def test_repeated_names_keep_every_value(self):
        # A dict of lists, sent to an input declared a plain dict, or as a map, gets each name's
        # values, not only the last of them
        obj = {"a": [1, 2], "b": [3]}
        value, _ = encoder.obj_to_value(obj)
        for declared in (
            tspb.DataType(multimap={}),
            tspb.DataType(multimap={"values": tspb.ScalarType.INT}),
            None,
        ):
            self.assertEqual(encoder.value_to_obj(value, declared), obj)
        ordered = encoder.value_to_obj(
            value,
            tspb.DataType(multimap={"container": tspb.MultiMapContainerType.ORDEREDMAP}),
        )
        self.assertIsInstance(ordered, collections.OrderedDict)
        self.assertEqual(list(ordered.items()), [("a", [1, 2]), ("b", [3])])
        # Unique names decode as before
        value, _ = encoder.obj_to_value({"a": 1, "b": 2})
        self.assertEqual(encoder.value_to_obj(value, tspb.DataType(multimap={})), {"a": 1, "b": 2})

    def test_pairs_to_a_list_input(self):
        # A list of (name, value) pairs reaches an input declared a list as the pairs
        pairs = [("a", 1), ("a", 2), ("b", 3)]
        value, dt = encoder.obj_to_value(pairs)
        self.assertEqual(dt.multimap.container, tspb.MultiMapContainerType.ORDEREDMULTIMAP)
        as_list = tspb.DataType(series={"container": tspb.SeriesContainerType.LIST})
        self.assertEqual(encoder.value_to_obj(value, as_list), pairs)
        float_list = tspb.DataType(
            series={"container": tspb.SeriesContainerType.LIST, "values": tspb.ScalarType.FLOAT}
        )
        self.assertEqual(
            encoder.value_to_obj(value, float_list), [("a", 1.0), ("a", 2.0), ("b", 3.0)]
        )

    def test_dict_of_lists_and_single_values(self):
        # A single value beside lists is that name's one value
        value, dt = encoder.obj_to_value({"a": [1, 2], "b": 3})
        self.assertEqual(dt.multimap.container, tspb.MultiMapContainerType.MULTIMAP)
        self.assertEqual(encoder.value_to_obj(value, dt), {"a": [1, 2], "b": [3]})

    def test_ints_as_declared_floats(self):
        # A list, ndarray, Series or dict of ints declared float goes as floats, so the
        # next brick, which decodes by the type it declares, gets the numbers
        def float_series(container):
            return tspb.DataType(
                series={"values": tspb.ScalarType.FLOAT, "container": container}
            )

        float_list = float_series(tspb.SeriesContainerType.LIST)
        float_map = tspb.DataType(multimap={"values": tspb.ScalarType.FLOAT})
        float_lists = tspb.DataType(
            multimap={
                "values": tspb.ScalarType.FLOAT,
                "container": tspb.MultiMapContainerType.MULTIMAP,
            }
        )
        cases = [
            ([1, 2], float_list, [1.0, 2.0]),
            ([1, None], float_list, [1.0, None]),
            ({"a": 1, "b": 2}, float_map, {"a": 1.0, "b": 2.0}),
            ({"a": [1, 2], "b": [3]}, float_lists, {"a": [1.0, 2.0], "b": [3.0]}),
        ]
        for obj, dt, expected in cases:
            value, sent = encoder.obj_to_value(obj, dt)
            self.assertEqual(sent, dt)
            decoded = encoder.value_to_obj(value, dt)
            self.assertEqual(decoded, expected)
            values = decoded.values() if isinstance(decoded, dict) else decoded
            numbers = [x for x in flatten_values(values) if x is not None]
            self.assertTrue(all(type(x) is float for x in numbers))
        ndarray = float_series(tspb.SeriesContainerType.NDARRAY)
        value, _ = encoder.obj_to_value(numpy.array([1, 2]), ndarray)
        self.assertEqual(list(encoder.value_to_obj(value, ndarray)), [1.0, 2.0])
        series = float_series(tspb.SeriesContainerType.SERIES)
        value, _ = encoder.obj_to_value(pandas.Series([1, 2], index=["a", "b"]), series)
        self.assertEqual(value.series.values.WhichOneof("union"), "floats")
        decoded = encoder.value_to_obj(value, series)
        self.assertEqual(decoded.to_dict(), {"a": 1.0, "b": 2.0})
        # Ints sent with a float type, as before, still decode as the numbers
        sent_as_ints = wtpb.Value(series={"values": {"ints": {"items": [1, 2]}}})
        self.assertEqual(encoder.value_to_obj(sent_as_ints, float_list), [1.0, 2.0])
        map_as_ints = wtpb.Value(
            multimap={"ints": {"items": [{"name": "a", "value": 1}]}}
        )
        self.assertEqual(encoder.value_to_obj(map_as_ints, float_map), {"a": 1.0})
        # A single int, as an int output or input sends one, is the float declared too
        float_scalar = tspb.DataType(scalar=tspb.ScalarType.FLOAT)
        one = encoder.value_to_obj(wtpb.Value(scalar={"int": 50000}), float_scalar)
        self.assertIs(type(one), float)
        self.assertEqual(one, 50000.0)
        self.assertIs(encoder.value_to_obj(wtpb.Value(scalar={"bool": True}), float_scalar), True)
        # Declared int, or undeclared, ints stay ints
        self.assertIs(type(encoder.value_to_obj(wtpb.Value(scalar={"int": 3}), None)), int)
        int_map = tspb.DataType(multimap={"values": tspb.ScalarType.INT})
        value, _ = encoder.obj_to_value({"a": 1}, int_map)
        self.assertEqual(encoder.value_to_obj(value, int_map), {"a": 1})
        value, dt = encoder.obj_to_value([1, numpy.int64(2)])
        self.assertEqual(dt.series.values, tspb.ScalarType.INT)
        self.assertEqual(encoder.value_to_obj(value, dt), [1, 2])

    def test_floats_as_declared_ints(self):
        # Floats where an int is declared, as another brick's float result or an API caller
        # sends them: whole ones arrive as ints, others keep their floats, and none is dropped
        def int_series(container):
            return tspb.DataType(
                series={"values": tspb.ScalarType.INT, "container": container}
            )

        int_list = int_series(tspb.SeriesContainerType.LIST)
        int_map = tspb.DataType(multimap={"values": tspb.ScalarType.INT})
        int_scalar = tspb.DataType(scalar=tspb.ScalarType.INT)
        for field in ("floats", "doubles"):
            whole = wtpb.Value(series={"values": {field: {"items": [1.0, 2.0]}}})
            decoded = encoder.value_to_obj(whole, int_list)
            self.assertEqual(decoded, [1, 2])
            self.assertTrue(all(type(x) is int for x in decoded))
            part = wtpb.Value(series={"values": {field: {"items": [1.0, 2.5]}}})
            self.assertEqual(encoder.value_to_obj(part, int_list), [1.0, 2.5])
        # A masked float is a placeholder, so NaN there doesn't keep the others floats
        masked = wtpb.Value(
            series={"values": {"floats": {"items": [1.0, math.nan]}, "masked": {1: wtpb.Array.NULL}}}
        )
        self.assertEqual(encoder.value_to_obj(masked, int_list), [1, None])
        nan = wtpb.Value(series={"values": {"floats": {"items": [1.0, math.nan]}}})
        decoded = encoder.value_to_obj(nan, int_list)
        self.assertEqual(decoded[0], 1.0)
        self.assertTrue(math.isnan(decoded[1]))
        # Another brick's result, declared int
        value, _ = encoder.obj_to_value([1.0, 2.0], int_list)
        self.assertEqual(encoder.value_to_obj(value, int_list), [1, 2])
        value, _ = encoder.obj_to_value({"a": 1.0}, int_map)
        self.assertEqual(encoder.value_to_obj(value, int_map), {"a": 1})
        value, _ = encoder.obj_to_value({"a": 1.5}, int_map)
        self.assertEqual(encoder.value_to_obj(value, int_map), {"a": 1.5})
        ndarray = int_series(tspb.SeriesContainerType.NDARRAY)
        value, _ = encoder.obj_to_value(numpy.array([1.0, 2.0]), ndarray)
        self.assertEqual(encoder.value_to_obj(value, ndarray).tolist(), [1, 2])
        series = int_series(tspb.SeriesContainerType.SERIES)
        value, _ = encoder.obj_to_value(
            pandas.Series([1.0, 3.0], index=["a", "b"]), series
        )
        decoded = encoder.value_to_obj(value, series)
        self.assertEqual(str(decoded.dtype), "int64")
        self.assertEqual(decoded.to_dict(), {"a": 1, "b": 3})
        # A float Series's NaN is a value, so it keeps its floats
        value, _ = encoder.obj_to_value(
            pandas.Series([1.0, None], index=["a", "b"]), series
        )
        decoded = encoder.value_to_obj(value, series)
        self.assertEqual(decoded["a"], 1.0)
        self.assertTrue(math.isnan(decoded["b"]))
        # A masked one is missing, as in an int Series
        value.series.values.masked[1] = wtpb.Array.NULL
        decoded = encoder.value_to_obj(value, series)
        self.assertEqual(str(decoded.dtype), "Int64")
        self.assertEqual(decoded.tolist(), [1, pandas.NA])
        # A single whole float is an int; a fraction stays a float for the brick to check
        whole = wtpb.Value(scalar={"float": 12.0})
        self.assertIs(type(encoder.value_to_obj(whole, int_scalar)), int)
        self.assertEqual(encoder.value_to_obj(whole, int_scalar), 12)
        part = wtpb.Value(scalar={"float": 12.5})
        self.assertEqual(encoder.value_to_obj(part, int_scalar), 12.5)
        self.assertIs(type(encoder.value_to_obj(whole, None)), float)
        # Values in a field the declared type doesn't read at all come as the wire has them
        strings = tspb.DataType(
            series={
                "values": tspb.ScalarType.STRING,
                "container": tspb.SeriesContainerType.LIST,
            }
        )
        ints = wtpb.Value(series={"values": {"ints": {"items": [1, 2]}}})
        self.assertEqual(encoder.value_to_obj(ints, strings), [1, 2])
        url_list = tspb.DataType(
            series={
                "values": tspb.ScalarType.URL,
                "container": tspb.SeriesContainerType.LIST,
            }
        )
        links = wtpb.Value(series={"values": {"strings": {"items": ["https://a"]}}})
        self.assertEqual(encoder.value_to_obj(links, url_list), ["https://a"])
        string_map = tspb.DataType(multimap={"values": tspb.ScalarType.STRING})
        map_ints = wtpb.Value(multimap={"ints": {"items": [{"name": "a", "value": 1}]}})
        self.assertEqual(encoder.value_to_obj(map_ints, string_map), {"a": 1})

    def test_ints_and_floats_are_floats(self):
        # A list or dict mixing ints and floats goes as floats, declared or not
        float_list = tspb.DataType(
            series={
                "values": tspb.ScalarType.FLOAT,
                "container": tspb.SeriesContainerType.LIST,
            }
        )
        float_map = tspb.DataType(multimap={"values": tspb.ScalarType.FLOAT})
        cases = [
            ([1.5, 3], None, [1.5, 3.0]),
            ([1.5, 3], float_list, [1.5, 3.0]),
            ([numpy.float32(0.5), numpy.int64(3)], None, [0.5, 3.0]),
            ({"mean": 1.5, "count": 3}, None, {"mean": 1.5, "count": 3.0}),
            ({"mean": 1.5, "count": 3}, float_map, {"mean": 1.5, "count": 3.0}),
            ({"mean": 1.5, "count": 3}, tspb.DataType(multimap={}), {"mean": 1.5, "count": 3.0}),
        ]
        for obj, declared, expected in cases:
            value, dt = encoder.obj_to_value(obj, declared)
            self.assertEqual(encoder.value_to_obj(value, declared or dt), expected)
        # NaN among ints is a float too
        value, dt = encoder.obj_to_value({"a": 1, "b": math.nan})
        self.assertEqual(dt.multimap.values, tspb.ScalarType.FLOAT)
        decoded = encoder.value_to_obj(value, dt)
        self.assertEqual(decoded["a"], 1.0)
        self.assertTrue(math.isnan(decoded["b"]))
        # A bool isn't a number here
        with self.assertRaises(encoder.CannotConvertObject):
            encoder.obj_to_value([True, 1.5])

    def test_dict_that_cannot_be_sent(self):
        # A dict of mixed types fails, as a list does, and names the output, instead of
        # sending no value
        for obj in ({"a": "x", "b": 1}, {"a": None}):
            with self.assertRaises(encoder.CannotConvertObject):
                encoder.obj_to_value(obj)
        with self.assertRaisesRegex(encoder.CannotConvertObject, r"^Cannot send the result: .*mixed"):
            encoder.encode_results({"a": "x", "b": 1}, {"": tspb.DataType(multimap={})})
        str_dt = tspb.DataType(scalar=tspb.ScalarType.STRING)
        with self.assertRaisesRegex(encoder.CannotConvertObject, r"^Cannot send output 'xs': "):
            encoder.encode_results({"xs": [1, "b"], "s": "x"}, {"xs": None, "s": str_dt})

    def test_value_that_cannot_be_sent_is_previewed(self):
        # The error shows the value's first items, a few levels deep, whatever its size or depth,
        # rather than all of it: a web API's answer of many records would make it megabytes long,
        # and a value nested past the recursion limit would fail with a RecursionError instead
        records = [{"id": i, "name": f"item {i}", "meta": {"x": i, "y": {"z": [i]}}} for i in range(100_000)]
        deep: object = 1
        for _ in range(20_000):
            deep = {"k": [deep, "s"]}
        self.addCleanup(take_apart, deep)
        for result, start in (
            (records, "Cannot send the result: [{'id': 0, 'name': 'item 0', 'meta': {'x': 0, 'y': {...}}}, "),
            ({"out": deep, "n": 1}, "Cannot send output 'out': a dict of values of mixed types, which has no one type "
             "to send: {'k': [{'k': [...]}, 's']}"),
            ({"out": dict.fromkeys("abcdefg", 1) | {"h": None}, "n": 1}, "Cannot send output 'out': a dict of int values "
             "with None or NaN among them, which only a dict of floats can hold: {'a': 1, 'b': 1, 'c': 1, 'd': 1, 'e': 1, ...}"),
        ):
            with self.subTest(start=start), self.assertRaises(encoder.CannotConvertObject) as caught:
                encoder.encode_results(result, None)
            self.assertTrue(str(caught.exception).startswith(start), str(caught.exception))
            self.assertLessEqual(len(str(caught.exception)), 400)
        # A dict keeps its keys' order, and a short value shows in full
        with self.assertRaisesRegex(encoder.CannotConvertObject, r": \{'b': 'x', 'a': 1\}$"):
            encoder.encode_results({"out": {"b": "x", "a": 1}, "n": 1}, None)

    def test_dict_with_keys_that_are_not_text(self):
        # Each key goes as a name: one that isn't text fails, naming the key and its type,
        # instead of protobuf's own error, or of a None key arriving as ""
        dates = pandas.DataFrame({"year": [2023, 2024], "x": [1.5, 2.0]})
        for obj, key in (
            (dates.groupby("year")["x"].sum().to_dict(), r"2023, of type int"),
            ({1: "a"}, r"1, of type int"),
            ({"a": 1.0, True: 1.0}, r"True, of type bool"),
            ({(1, 2): 3}, r"\(1, 2\), of type tuple"),
            ({datetime.date(2024, 1, 1): 3}, r"datetime\.date\(2024, 1, 1\), of type date"),
            ({"a": [1, 2], 3: [4]}, r"3, of type int"),
            ({None: 1}, r"None, of type NoneType"),
            (collections.OrderedDict([(1, 2)]), r"1, of type int"),
        ):
            with self.assertRaisesRegex(
                encoder.CannotConvertObject, r"^Cannot send the result: a dict whose keys aren't all text, such as " + key
            ):
                encoder.encode_results(obj, {"": tspb.DataType(multimap={})})
        # Text keys, numpy's included, go as they did
        for obj in ({"a": 1}, {numpy.str_("a"): 1.0}, collections.OrderedDict([("a", "x")]), [("a", 1), ("a", 2)]):
            value, _ = encoder.obj_to_value(obj)
            self.assertEqual(value.WhichOneof("union"), "multimap")

    def test_missing_scalar_results(self):
        # A missing time, as pandas gives for the latest of no times, or a missing value, goes
        # as None does, declared as a time or not
        missing = (
            pandas.NaT,
            numpy.datetime64("NaT"),
            numpy.datetime64("NaT", "ns"),
            pandas.NA,
        )
        types = (
            None,
            tspb.DataType(scalar=tspb.ScalarType.TIMESTAMP),
            tspb.DataType(scalar=tspb.ScalarType.DATETIME),
            tspb.DataType(scalar=tspb.ScalarType.DATE),
        )
        none = encoder.encode_results(None, None)
        for obj in missing:
            for dt in types:
                with self.subTest(obj=obj, dt=dt):
                    self.assertEqual(encoder.encode_results(obj, dt and {"": dt}), none)
        # And as one output of several
        vm = encoder.encode_results({"latest": pandas.NaT, "count": 0}, None)
        self.assertEqual(encoder.value_map_to_obj_map(vm, None), {"latest": None, "count": 0})

    def test_none_in_a_dict(self):
        # A dict's values have no null mask: None goes as NaN in a dict of floats, and
        # fails in a dict of another type but dates, instead of arriving as 0 or ''
        # (test_multimap_missing_date_round_trip)
        float_map = tspb.DataType(multimap={"values": tspb.ScalarType.FLOAT})
        for obj in ({"a": 1.5, "b": None}, {"a": 1, "b": None}, {"a": 1.5, "b": pandas.NA}):
            value, dt = encoder.obj_to_value(obj, float_map)
            decoded = encoder.value_to_obj(value, dt)
            self.assertEqual(decoded["a"], float(obj["a"]))
            self.assertTrue(math.isnan(decoded["b"]))
        value, _ = encoder.obj_to_value({"a": None}, float_map)
        self.assertTrue(math.isnan(encoder.value_to_obj(value, float_map)["a"]))
        value, dt = encoder.obj_to_value({"a": 1.5, "b": None})
        self.assertTrue(math.isnan(encoder.value_to_obj(value, dt)["b"]))
        int_map = tspb.DataType(multimap={"values": tspb.ScalarType.INT})
        rejected = [
            ({"a": 1, "b": None}, int_map),
            ({"a": 1, "b": None}, None),
            ({"a": "x", "b": None}, None),
            ({"a": True, "b": None}, None),
        ]
        for obj, declared in rejected:
            with self.assertRaisesRegex(encoder.CannotConvertObject, "only a dict of floats"):
                encoder.obj_to_value(obj, declared)

    def test_iso8601_decode(self):
        ts = wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp()
        ts.FromJsonString("2024-01-02T03:04:05.500Z")
        value = wtpb.Value(scalar={"timestamp": ts})
        dt = tspb.DataType(scalar=tspb.ScalarType.ISO8601)
        self.assertEqual(encoder.value_to_obj(value, dt), "2024-01-02T03:04:05.500Z")

    def test_decode_without_data_type(self):
        ts = wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp(seconds=1704164645)
        value = wtpb.Value(scalar={"timestamp": ts})
        expected = pandas.Timestamp("2024-01-02T03:04:05", tz="UTC")
        self.assertEqual(encoder.value_to_obj(value), expected)
        vmap = wtpb.ValueMap(items=[wtpb.NamedValue(name="unlisted", value=value)])
        self.assertEqual(encoder.value_map_to_obj_map(vmap, {}), {"unlisted": expected})
        value, _ = encoder.obj_to_value(pandas.Series([1, 2]))
        self.assertEqualSeries(encoder.value_to_obj(value), pandas.Series([1, 2]))

    def test_dataframe_data_type(self):
        df = pandas.DataFrame.from_dict({"int": [1, 2, 3], "letters": ["a", "b", "c"]})
        value, dt = encoder.obj_to_value(df)
        inferred = encoder.value_data_type(value)
        self.assertEqual(
            list(inferred.dataframe.arrays),
            [tspb.ScalarType.INT, tspb.ScalarType.STRING],
        )
        self.assertEqual(inferred.dataframe.arrays, dt.dataframe.arrays)
        self.assertEqual(inferred.dataframe.cols_index, dt.dataframe.cols_index)

    def test_floats_and_doubles(self):
        def chk(field, values):
            arr = encoder.encode_array(values, tspb.ScalarType.FLOAT)
            self.assertEqual(arr.WhichOneof("union"), field)
            self.assertEqual(encoder.decode_array(arr, tspb.ScalarType.FLOAT), values)

        # doubles only when float32 would round a value
        chk("floats", [1.5, -0.0, numpy.inf])
        chk("doubles", [0.1, 1.5])
        chk("doubles", [16777217.0])
        chk("doubles", [1e39])
        nan = encoder.encode_array([numpy.nan], tspb.ScalarType.FLOAT)
        self.assertEqual(nan.WhichOneof("union"), "floats")
        self.assertEqual(len(nan.masked), 0)
        # floats from an older writer read as float32
        old = wtpb.Array(floats=wtpb.FloatArray(items=[0.1]))
        self.assertEqual(
            encoder.decode_array(old, tspb.ScalarType.FLOAT), [0.10000000149011612]
        )
        self.assertEqual(
            encoder.tsobj_scalar_type(wtpb.Array(doubles={"items": [0.1]})),
            tspb.ScalarType.FLOAT,
        )

    def test_null_mask(self):
        def chk(expect, values, scalar_type):
            arr = encoder.encode_array(values, scalar_type)
            self.assertEqual(arr, expect)
            self.assertEqual(encoder.decode_array(arr, scalar_type), values)

        NULL = wtpb.Array.NULL
        chk(
            wtpb.Array(strings={"items": ["a", ""]}, masked={1: NULL}),
            ["a", None],
            tspb.ScalarType.STRING,
        )
        chk(
            wtpb.Array(ints={"items": [0, 2]}, masked={0: NULL}),
            [None, 2],
            tspb.ScalarType.INT,
        )
        chk(
            wtpb.Array(bools={"items": [False]}, masked={0: NULL}),
            [None],
            tspb.ScalarType.BOOL,
        )
        arr = encoder.encode_array([1.5, None], tspb.ScalarType.FLOAT)
        self.assertEqual(dict(arr.masked), {1: NULL})
        self.assertTrue(numpy.isnan(arr.floats.items[1]))
        # NaN is a missing element, except among floats
        self.assertEqual(
            dict(encoder.encode_array(["a", numpy.nan], tspb.ScalarType.STRING).masked),
            {1: NULL},
        )
        # MISSING reads as NULL, and a key past the items is ignored
        arr = wtpb.Array(
            ints={"items": [1, 2]}, masked={0: wtpb.Array.MISSING, 5: NULL}
        )
        self.assertEqual(encoder.decode_array(arr, tspb.ScalarType.INT), [None, 2])

    def test_missing_in_pandas(self):
        self.encode_decode(pandas.Series([1, None], dtype="Int64"))
        self.encode_decode(pandas.Series([True, None], dtype="boolean"))
        self.encode_decode(pandas.Series(["a", None]))
        self.encode_decode(
            pandas.Series(utc_times(["2024-01-02", None]))
        )
        self.encode_decode(pandas.Series([1, 2], index=pandas.Index(["a", None])))
        self.encode_decode(
            pandas.DataFrame(
                {"i": pandas.array([None, 7], dtype="Int64"), "s": ["x", None]}
            )
        )

    def encode_decode(self, value, expected=None, data_type=None):
        encoded, dt = encoder.obj_to_value(value)
        print(f"Encoded: DT: {dt}, VALUE: {encoded}\n")
        if data_type is not None:
            dt = data_type
        decoded = encoder.value_to_obj(encoded, dt)
        print(f"Decoded: {decoded}\n")
        if expected is None:
            expected = value
        if isinstance(expected, numpy.ndarray):
            self.assertEqualNarrays(decoded, expected)
        elif isinstance(expected, pandas.Series):
            self.assertEqualSeries(decoded, expected)
        elif isinstance(expected, pandas.DataFrame):
            self.assertEqualDataFrames(decoded, expected)
        else:
            self.assertEqual(decoded, expected)


def flatten_values(values):
    for x in values:
        if isinstance(x, list):
            yield from x
        else:
            yield x
