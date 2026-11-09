'''The table in a JSON or JSON Lines file: its list of records, found or followed by a path, a
table of columns, or its values.'''
import json

import pandas as pd


def read_json(text, records, name):
    text = text.strip()
    if not text:
        return pd.DataFrame()
    try:
        payload = json.loads(text)
    except ValueError:
        # JSON Lines: one value a line
        try:
            payload = [json.loads(line) for line in text.splitlines() if line.strip()]
        except ValueError as err:
            raise ValueError(f"The file isn't JSON or JSON Lines: {err}") from err
    if records:
        payload = _follow(payload, records)
    elif isinstance(payload, dict):
        lists = [k for k, v in payload.items() if isinstance(v, list) and v and all(isinstance(x, dict) for x in v)]
        if len(lists) == 1:
            payload = payload[lists[0]]
        elif payload and all(isinstance(v, list) for v in payload.values()) and len({len(v) for v in payload.values()}) == 1:
            return pd.DataFrame(payload)
    if isinstance(payload, list):
        if all(isinstance(x, dict) for x in payload):
            return pd.json_normalize(payload)
        if all(isinstance(x, list) for x in payload) and payload:
            return pd.DataFrame(payload[1:], columns=[str(c) for c in payload[0]])
        return pd.DataFrame({'value': payload})
    if isinstance(payload, dict):
        return pd.json_normalize([payload])
    return pd.DataFrame({'value': [payload]})


def _follow(payload, records):
    '''The value at records, a path of keys and list indexes joined by dots, in the JSON payload.'''
    for key in records.split('.'):
        if isinstance(payload, dict) and key in payload:
            payload = payload[key]
        elif isinstance(payload, list) and key.isdigit() and int(key) < len(payload):
            payload = payload[int(key)]
        else:
            raise LookupError(f"The JSON has no '{key}' on the way to records '{records}'.")
    return payload
