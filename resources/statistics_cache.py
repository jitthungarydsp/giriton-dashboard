"""Short-lived, process-local cache for already authorized statistics."""
from collections import OrderedDict
from concurrent.futures import Future
from copy import deepcopy
from threading import Lock
from time import monotonic


class StatisticsCache:
    def __init__(self, ttl=120, limit=256):
        self.ttl, self.limit = ttl, limit
        self.lock = Lock()
        self.entries = OrderedDict()
        self.pending = {}
        self.generation = 0

    def clear(self):
        with self.lock:
            self.entries.clear()
            self.generation += 1

    def get(self, key, build):
        with self.lock:
            entry = self.entries.get(key)
            if entry and entry[0] > monotonic():
                self.entries.move_to_end(key)
                return deepcopy(entry[1])
            self.entries.pop(key, None)
            pending_key = (self.generation, key)
            future = self.pending.get(pending_key)
            owner = future is None
            if owner:
                future = Future()
                self.pending[pending_key] = future
        if not owner:
            return deepcopy(future.result())
        try:
            value = build()
            with self.lock:
                if pending_key[0] == self.generation:
                    self.entries[key] = (monotonic() + self.ttl, deepcopy(value))
                    self.entries.move_to_end(key)
                    while len(self.entries) > self.limit:
                        self.entries.popitem(last=False)
                self.pending.pop(pending_key, None)
            future.set_result(value)
            return deepcopy(value)
        except BaseException as error:
            with self.lock:
                self.pending.pop(pending_key, None)
            future.set_exception(error)
            raise
